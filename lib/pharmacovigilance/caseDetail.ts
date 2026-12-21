import type sqlTypes from 'mssql';
import { sql } from '../mssqlPool';
import { getPharmacovigilanceCompanyIds, getPharmacovigilanceManageCompanyIds, vigilanceRequestOf } from './access';
import { DEFAULT_CASE_STATUS, type CaseEvent, type ClassificationKey } from './cases';
import { loadCases, loadEvents } from './casesDb';
import { VIGILANCE_PROGRAMS, type VigilanceProgram } from './constants';
import { storedLocalToUtcIso } from './dossier';
import { reporterContact, type FormValue } from './fields';

type Pool = sqlTypes.ConnectionPool;

export type CaseAccess =
  | { ok: true; companyId: number; canManage: boolean; program: VigilanceProgram }
  | { ok: false; status: 403 | 404; error: string };

/**
 * Access to ONE vigilance case: the subprocess of the case program (pharmacovigilance or
 * technovigilance) for the request company. `manage` (export dossier, edit templates) also
 * needs the «Gestionar» marker of that program.
 */
export async function caseAccess(pool: Pool, email: string, requestId: number, level: 'view' | 'manage' = 'view'): Promise<CaseAccess> {
  const info = await vigilanceRequestOf(pool, requestId);
  if (info === null) return { ok: false, status: 404, error: 'Solicitud no encontrada' };
  const label = VIGILANCE_PROGRAMS[info.program].label.toLowerCase();
  const [view, manage] = await Promise.all([
    getPharmacovigilanceCompanyIds(email, info.program),
    getPharmacovigilanceManageCompanyIds(email, info.program),
  ]);
  if (!view.includes(info.companyId)) return { ok: false, status: 403, error: `No tiene permiso para ver esta solicitud de ${label}.` };
  const canManage = manage.includes(info.companyId);
  if (level === 'manage' && !canManage) {
    return { ok: false, status: 403, error: `Esta acción requiere el permiso «Gestionar ${label}».` };
  }
  return { ok: true, companyId: info.companyId, canManage, program: info.program };
}

export type CaseDetail = {
  request: {
    id: number;
    consecutive: string | null;
    company: string;
    companyId: number;
    process: string;
    subject: string | null;
    createdAt: string;
    statusId: number;
    status: string;
    resolution: string | null;
    resolvedAt: string | null;
  };
  formValues: FormValue[];
  tasks: {
    id: number;
    task: string;
    status: string;
    statusId: number;
    assigned: string | null;
    startDate: string | null;
    endDate: string | null;
    resolvedAt: string | null;
    resolution: string | null;
  }[];
  caseStatus: string;
  classification: ClassificationKey;
  casesAvailable: boolean;
  events: CaseEvent[];
  reporter: { name: string | null; email: string | null };
};

/** First event of every case: the report reception (stored or synthesized for older cases). */
export function withReceivedEvent(events: CaseEvent[], receivedAt: string): CaseEvent[] {
  if (events.some((e) => e.type === 'received')) return events;
  return [
    {
      id: 0,
      type: 'received',
      statusKey: DEFAULT_CASE_STATUS,
      visibility: 'reporter',
      channel: 'web',
      message: 'Reporte recibido y registrado en el sistema.',
      emailTo: null,
      emailSubject: null,
      createdByName: 'Sistema',
      createdAt: receivedAt,
    },
    ...events,
  ];
}

export async function loadCaseDetail(pool: Pool, requestId: number): Promise<CaseDetail | null> {
  const [header, values, tasks] = await Promise.all([
    pool.request().input('id', sql.Int, requestId).query<{
      id: number;
      consecutive: string | null;
      company: string;
      id_company: number;
      process: string;
      subject_request: string | null;
      created_at: Date;
      status_req: number;
      status: string;
      resolution: string | null;
      date_resolution: Date | null;
    }>(`
      SELECT TOP 1 rg.id, rg.consecutive, c.company, rg.id_company, pc.process, rg.subject_request, rg.created_at,
             rg.status_req, sc.status, rg.resolution, rg.date_resolution
      FROM requests_general rg
      INNER JOIN company c ON c.id_company = rg.id_company
      INNER JOIN process_category_request_general pcrg ON pcrg.id_request_general = rg.id
      INNER JOIN process_category pc ON pc.id = pcrg.id_process_category
      INNER JOIN status_case sc ON sc.id_status_case = rg.status_req
      WHERE rg.id = @id
    `),
    pool.request().input('id', sql.Int, requestId).query<{ field_label: string; display_order: number | null; value: string | null }>(`
      SELECT f.field_label, f.display_order, COALESCE(o.option_label, v.value_text) AS value
      FROM request_form_value v
      INNER JOIN process_form_field f ON f.id = v.id_form_field
      LEFT JOIN process_form_field_option o ON o.id = v.id_option
      WHERE v.id_request_general = @id
      ORDER BY f.display_order, f.id
    `),
    pool.request().input('id', sql.Int, requestId).query<{
      id: number;
      task: string;
      status: string;
      id_status: number;
      assigned: string | null;
      start_date: Date | null;
      end_date: Date | null;
      date_resolution: Date | null;
      resolution: string | null;
    }>(`
      SELECT trg.id, tpc.task, sct.status, trg.id_status, ua.name AS assigned,
             trg.start_date, trg.end_date, trg.date_resolution, trg.resolution
      FROM task_request_general trg
      INNER JOIN task_process_category tpc ON tpc.id = trg.id_task
      INNER JOIN status_case sct ON sct.id_status_case = trg.id_status
      LEFT JOIN [user] ua ON ua.id = trg.id_assigned
      WHERE trg.id_request_general = @id
      ORDER BY trg.id
    `),
  ]);
  const h = header.recordset[0];
  if (!h) return null;

  const [cases, events] = await Promise.all([loadCases(pool, [requestId]), loadEvents(pool, requestId)]);
  const current = cases.cases.get(requestId);
  const receivedAt = storedLocalToUtcIso(h.created_at) ?? new Date().toISOString();
  const formValues: FormValue[] = values.recordset.map((v) => ({ label: v.field_label, value: v.value, displayOrder: v.display_order }));

  return {
    request: {
      id: h.id,
      consecutive: h.consecutive,
      company: h.company.trim(),
      companyId: h.id_company,
      process: h.process,
      subject: h.subject_request,
      createdAt: receivedAt,
      statusId: h.status_req,
      status: h.status,
      resolution: h.resolution,
      resolvedAt: storedLocalToUtcIso(h.date_resolution),
    },
    formValues,
    tasks: tasks.recordset.map((t) => ({
      id: t.id,
      task: t.task,
      status: t.status,
      statusId: t.id_status,
      assigned: t.assigned,
      startDate: storedLocalToUtcIso(t.start_date),
      endDate: storedLocalToUtcIso(t.end_date),
      resolvedAt: storedLocalToUtcIso(t.date_resolution),
      resolution: t.resolution,
    })),
    caseStatus: current?.statusKey ?? DEFAULT_CASE_STATUS,
    // The team classifies the case; the reporter's answer is only a hint shown in the detail.
    classification: current?.classification ?? 'unclassified',
    casesAvailable: cases.available && events.available,
    events: withReceivedEvent(events.events, receivedAt),
    reporter: reporterContact(formValues),
  };
}
