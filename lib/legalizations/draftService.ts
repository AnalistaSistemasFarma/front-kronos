import 'server-only';
import { InvoiceLockError, withInvoiceCreationLock } from '../invoices/creationGuards';
import { sql, withMssqlPool } from '../mssqlPool';
import { fireAndForgetNotification, notifyActivityAssigned } from '../notificationEvents.js';
import { prisma } from '../prisma';
import type { FieldValues, FormField } from '../requests-general/requestForm';
import { filledAtTask, parseTableValue, serializeTableValue, TABLE_FIELD_TYPE, type TableColumn, type TableRow } from '../requests-general/tableField';
import { sapGet, sapLogout, type SapSession } from '../sap/serviceLayer';
import { canWriteInSap, NOT_A_TEST_DATABASE } from '../sap/testDatabaseGuard';
import { finishStep, startStep, type TriggeredBy } from '../workflow-sap/executionLog';
import { fireConditionalTasksForRequest } from '../workflow/fireConditionalTasks';
import { buildDraft, CREATE_DRAFT_ACTION, DRAFT_STATES } from './draft';
import { nitDigits } from './invoiceReading';
import { parseSavedSuppliers, PENDING_SUPPLIERS_FIELD, PENDING_SUPPLIERS_OPTION, savedSuppliers, stillMissingText, suppliersOf, type PendingSupplier } from './pendingSuppliers';
import { parseWarnings } from './readingWarnings';
import { columnReader, creditorCode, legalizationFields, legalizationTotal } from './requestTable';
import { loginLegalizationCompany, lookUpInvoices, readCatalog, readSupplier, type LegalizationCompany } from './sapCatalog';
import { findDraft, readAccountingUse, writeDraft } from './sapDraft';

/**
 * Legalization of a payment request. The person who asks for the payment only attaches the invoices. After the
 * authorization an AI agent reads them in its own task ("filledAtTask" in the configuration of the table, see
 * readingTask.ts), and accounting gets the table and the SAP draft.
 */

const CANCELLED_REQUEST = 3;
/** Step of the history with the result of a reading. */
export const READ_ACTION = 'legalization.read';
const MAX_ROWS = 200;
const MAX_CELL = 500;

export async function companyOf(idCompany: number): Promise<LegalizationCompany | null> {
  const company = await prisma.company.findUnique({ where: { id_company: idCompany }, include: { sap_endpoints: true } });
  const ep = company?.sap_endpoints.find((e) => e.is_active);
  if (!company || !ep?.base_url || !ep.client) return null;
  return {
    idCompany: company.id_company,
    companyName: company.company.trim(),
    endpoint: { baseUrl: ep.base_url, username: ep.username ?? '', password: ep.password ?? '', companyDB: ep.client },
  };
}

export interface Legalization {
  requestId: number;
  idCompany: number;
  /** Closed or cancelled requests do not get new drafts. */
  status: number;
  fieldId: number;
  /** Task of the agent that reads the invoices. */
  taskTemplateId: number;
  columns: TableColumn[];
  rows: TableRow[];
  creditor: string;
  amount: number;
}

/** Null when the request is not a legalization that an agent reads. */
export async function loadLegalization(requestId: number): Promise<Legalization | null> {
  type Saved = { id: number; field_label: string; field_type: string; config_json: string | null; value_text: string | null; id_company: number; status_req: number };
  const saved = await withMssqlPool(async (pool) =>
    (await pool.request().input('r', sql.Int, requestId).query<Saved>(`
      SELECT f.id, f.field_label, f.field_type, f.config_json, v.value_text, rg.id_company, rg.status_req
      FROM requests_general rg
      INNER JOIN process_category_request_general pcr ON pcr.id_request_general = rg.id
      INNER JOIN process_form_field f ON f.id_process_category = pcr.id_process_category AND f.active = 1
      LEFT JOIN request_form_value v ON v.id_form_field = f.id AND v.id_request_general = rg.id
      WHERE rg.id = @r
        AND (NOT EXISTS (SELECT 1 FROM field_condition_option c WHERE c.id_form_field = f.id)
          OR EXISTS (SELECT 1 FROM field_condition_option c INNER JOIN request_form_value o ON o.id_option = c.id_option AND o.id_request_general = rg.id
                     WHERE c.id_form_field = f.id));`)).recordset
  );
  if (!saved.length) return null;
  const fields: FormField[] = saved.map(({ id, field_label, field_type, config_json }) => ({ id, field_label, field_type, config_json, required: false, options: [], conditions: [] }));
  const found = legalizationFields(fields);
  const taskTemplateId = filledAtTask(found?.table.config_json);
  if (!found || taskTemplateId === null) return null;
  const values: FieldValues = {};
  for (const s of saved) if (s.value_text !== null && s.field_type !== TABLE_FIELD_TYPE) values[s.id] = s.value_text;
  return {
    requestId,
    idCompany: saved[0].id_company,
    status: Number(saved[0].status_req),
    fieldId: found.table.id,
    taskTemplateId,
    columns: found.columns,
    rows: parseTableValue(saved.find((s) => s.id === found.table.id)?.value_text).rows,
    creditor: creditorCode(fields, values),
    amount: Number(found.amount ? values[found.amount.id] : 0) || 0,
  };
}

export interface LegalizationAccess {
  legalization: Legalization;
  canRead: boolean;
  /** Whoever has a task in the request, owns the process or administers. Who only asks for the payment may not. */
  canCreate: boolean;
}

/** Null when the request is not a legalization, or it is not authorized yet. */
export async function legalizationAccess(requestId: number, userId: string): Promise<LegalizationAccess | null> {
  const legalization = await loadLegalization(requestId);
  if (!legalization) return null;
  type Access = { is_requester: number; manages: number; authorized: number };
  const row = await withMssqlPool(async (pool) =>
    (await pool.request().input('r', sql.Int, requestId).input('u', sql.NVarChar(50), userId).query<Access>(`
      SELECT CASE WHEN rg.id_requester = @u THEN 1 ELSE 0 END AS is_requester,
        CASE WHEN EXISTS (
          SELECT 1 FROM task_request_general t WHERE t.id_request_general = rg.id AND (t.id_assigned = @u OR t.id_executor_final = @u)
        ) OR EXISTS (
          SELECT 1 FROM process_category_request_general pcrg
          INNER JOIN user_process_category_request_general upc ON upc.id_process_category = pcrg.id_process_category
          WHERE pcrg.id_request_general = rg.id AND upc.id_user = @u
        ) OR EXISTS (SELECT 1 FROM [user] a WHERE a.id = @u AND a.role IN ('admin', 'super_user')) THEN 1 ELSE 0 END AS manages,
        CASE WHEN EXISTS (
          SELECT 1 FROM task_request_general t INNER JOIN task_process_category tpc ON tpc.id = t.id_task
          WHERE t.id_request_general = rg.id AND tpc.is_authorization = 1 AND t.id_status = 2
        ) AND NOT EXISTS (
          SELECT 1 FROM task_request_general t INNER JOIN task_process_category tpc ON tpc.id = t.id_task
          WHERE t.id_request_general = rg.id AND tpc.is_authorization = 1 AND t.id_status NOT IN (2, 3)
        ) THEN 1 ELSE 0 END AS authorized
      FROM requests_general rg
      WHERE rg.id = @r;`)).recordset[0]
  );
  if (Number(row?.authorized) !== 1) return null;
  const manages = Number(row.manages) === 1;
  return {
    legalization,
    canRead: manages || Number(row.is_requester) === 1,
    canCreate: manages && legalization.status !== CANCELLED_REQUEST,
  };
}

/** Keeps only the cells of the table, with values that fit. */
export function cleanRows(raw: unknown, columns: TableColumn[]): TableRow[] | null {
  if (!Array.isArray(raw) || raw.length > MAX_ROWS) return null;
  const rows: TableRow[] = [];
  for (const item of raw as (Record<string, unknown> | null)[]) {
    if (!item || typeof item !== 'object') return null;
    const row: TableRow = {};
    for (const { key } of columns) {
      const value = item[key];
      if (typeof value === 'number' && Number.isFinite(value)) row[key] = value;
      else if (typeof value === 'string' && value) row[key] = value.slice(0, MAX_CELL);
    }
    if (Object.keys(row).length) rows.push(row);
  }
  return rows;
}

/**
 * `reading`: rows of the agent. They are saved only while its task is open and no draft appeared after `knownDraft`,
 * the last number when the reading began. False when they were not saved.
 */
export async function saveRows(legalization: Legalization, rows: TableRow[], reading?: { taskRequestId: number; knownDraft: string | null }): Promise<boolean> {
  const r = await withMssqlPool((pool) =>
    pool.request().input('r', sql.Int, legalization.requestId).input('f', sql.Int, legalization.fieldId).input('v', sql.NVarChar(sql.MAX), serializeTableValue(rows))
      .input('t', sql.Int, reading?.taskRequestId ?? null).input('d', sql.Int, Number(reading?.knownDraft ?? 0)).input('a', sql.NVarChar(50), CREATE_DRAFT_ACTION).query<{ saved: number }>(`
      IF @t IS NOT NULL AND (
        NOT EXISTS (SELECT 1 FROM task_request_general WHERE id = @t AND id_request_general = @r AND id_status NOT IN (2, 3))
        OR EXISTS (SELECT 1 FROM dbo.workflow_execution_log WHERE id_request_general = @r AND action_key = @a AND status = N'ok' AND sap_doc_num <> @d))
      BEGIN
        SELECT 0 AS saved;
        RETURN;
      END;
      UPDATE request_form_value SET value_text = @v WHERE id_request_general = @r AND id_form_field = @f;
      IF @@ROWCOUNT = 0
        INSERT INTO request_form_value (id_request_general, id_form_field, id_option, value_text) VALUES (@r, @f, NULL, @v);
      SELECT 1 AS saved;`)
  );
  return Number(r.recordset[0]?.saved) === 1;
}

const supplierRows = ({ columns, rows }: Legalization): PendingSupplier[] => {
  const cell = columnReader(columns);
  return suppliersOf(rows.map((row) => ({ nit: nitDigits(cell(row, 'nit')), name: String(cell(row, 'nombre del tercero') ?? '') })));
};

/** Gives the task to who creates suppliers in the company. False when the process does not have that task. */
async function openSupplierTask(requestId: number): Promise<boolean> {
  return withMssqlPool(async (pool) => {
    const r = await pool.request()
      .input('r', sql.Int, requestId)
      .input('f', sql.NVarChar(200), PENDING_SUPPLIERS_FIELD)
      .input('o', sql.NVarChar(200), PENDING_SUPPLIERS_OPTION)
      .query<{ marked: number }>(`
        INSERT INTO request_form_value (id_request_general, id_form_field, id_option, value_text, locked)
        SELECT @r, f.id, o.id, NULL, 1
        FROM process_category_request_general pcr
        INNER JOIN process_form_field f ON f.id_process_category = pcr.id_process_category AND f.field_label = @f
        INNER JOIN process_form_field_option o ON o.id_form_field = f.id AND o.option_label = @o AND o.active = 1
        WHERE pcr.id_request_general = @r
          AND NOT EXISTS (SELECT 1 FROM request_form_value v WHERE v.id_request_general = @r AND v.id_option = o.id);
        SELECT COUNT(*) AS marked FROM request_form_value v
        INNER JOIN process_form_field f ON f.id = v.id_form_field AND f.field_label = @f
        INNER JOIN task_condition_option c ON c.id_option = v.id_option
        INNER JOIN task_process_category t ON t.id = c.id_task AND t.active = 1
        WHERE v.id_request_general = @r;`);
    if (!Number(r.recordset[0]?.marked ?? 0)) return false;
    // It creates the task only once for each request. A later reading may find another supplier: the same task opens again.
    await fireConditionalTasksForRequest(pool, { requestId });
    type Reopened = { id: number; id_assigned: string | null; subject_request: string | null; task: string };
    const reopened = await pool.request().input('r', sql.Int, requestId).input('f', sql.NVarChar(200), PENDING_SUPPLIERS_FIELD).query<Reopened>(`
      DECLARE @reopened TABLE (id INT);
      UPDATE t SET id_status = 4, resolution = NULL, date_resolution = NULL, end_date = NULL, id_executor_final = NULL
      OUTPUT INSERTED.id INTO @reopened
      FROM task_request_general t
      WHERE t.id_request_general = @r AND t.id_status IN (2, 3)
        AND EXISTS (SELECT 1 FROM task_condition_option c
                    INNER JOIN process_form_field_option o ON o.id = c.id_option
                    INNER JOIN process_form_field f ON f.id = o.id_form_field AND f.field_label = @f
                    WHERE c.id_task = t.id_task);
      SELECT t.id, t.id_assigned, rg.subject_request, tpc.task
      FROM @reopened x INNER JOIN task_request_general t ON t.id = x.id
      INNER JOIN task_process_category tpc ON tpc.id = t.id_task
      INNER JOIN requests_general rg ON rg.id = t.id_request_general;`);
    for (const t of reopened.recordset) {
      fireAndForgetNotification(notifyActivityAssigned({ taskId: t.id, userId: t.id_assigned, requestId, subject: t.subject_request, taskName: t.task }));
    }
    return true;
  });
}

async function readCreditor(sap: SapSession, code: string) {
  if (!code) return null;
  const data = await sapGet<{ value?: { CardCode: string; CardName: string }[] }>(sap, `BusinessPartners?$select=CardCode,CardName&$filter=CardCode eq '${encodeURIComponent(code.replace(/'/g, "''"))}'`);
  const partner = data.value?.[0];
  return partner ? { code: partner.CardCode, name: partner.CardName } : null;
}

type Outcome = { code: string; total: number; isNew: boolean } | { problems: string[] } | { missing: PendingSupplier[] };

async function attempt(legalization: Legalization, sap: SapSession, company: LegalizationCompany): Promise<Outcome> {
  const { requestId, columns, rows } = legalization;
  // One draft for each request: a second run finds the first one.
  const current = await findDraft(sap, requestId, await savedCode(requestId));
  if (current) return { code: current.code, total: current.total, isNew: false };
  if (!rows.length) return { problems: ['Todavía no se han leído las facturas.'] };

  const cell = columnReader(columns);
  const refs = rows
    .map((row) => ({ supplierNit: nitDigits(cell(row, 'nit')), documentNumber: String(cell(row, 'numero de factura', 'factura') ?? '') }))
    .filter((r) => r.supplierNit);
  const { recorded, suppliers } = await lookUpInvoices(sap, refs);
  const missing = supplierRows(legalization).filter((s) => !suppliers[s.nit]?.registered);
  if (missing.length && (await openSupplierTask(requestId))) return { missing };

  const catalog = await readCatalog(sap, company.companyName);
  const creditor = await readCreditor(sap, legalization.creditor);
  const use = await readAccountingUse(sap, creditor?.code ?? '');
  const { problems, draft } = buildDraft({
    requestId,
    columns,
    rows,
    facts: { catalog, creditor, suppliers, recorded, ...use },
    sapUser: company.endpoint.username,
    today: new Date().toLocaleDateString('en-CA', { timeZone: 'America/Bogota' }),
  });
  if (!draft) return { problems };
  return { code: await writeDraft(sap, requestId, draft), total: draft.total, isNew: true };
}

/** One attempt for each request at a time, also between two servers: the second one finds the draft of the first. */
const draftLock = (requestId: number) => ({
  name: `legalization-draft:${requestId}`,
  waitMs: 10_000,
  busyMessage: 'El borrador de esta legalización ya se está creando. Espera un momento y revisa de nuevo.',
});
const LOCK_UNAVAILABLE = 'No se pudo reservar la creación del borrador. Intenta de nuevo en un momento. No se creó nada.';

async function run(requestId: number, triggeredBy: TriggeredBy): Promise<void> {
  const legalization = await loadLegalization(requestId);
  if (!legalization) return;
  const step = await startStep({
    idRequest: requestId,
    stepKind: 'sap',
    stepName: 'Crear borrador de legalización',
    actionKey: CREATE_DRAFT_ACTION,
    triggeredBy,
    idCompany: legalization.idCompany,
    sapEntity: 'U_HBT_LEGENC',
  });
  const fail = (problems: string[]) => finishStep(step, { status: 'error', error: problems.join('\n') });
  let sap: SapSession | null = null;
  try {
    const company = await companyOf(legalization.idCompany);
    if (!company) return await fail(['La empresa no tiene conexión activa con SAP.']);
    if (!canWriteInSap(company.endpoint.companyDB)) return await fail([NOT_A_TEST_DATABASE]);
    const session = (sap = await loginLegalizationCompany(company));
    const result = await withInvoiceCreationLock([draftLock(requestId)], () => attempt(legalization, session, company));
    if ('problems' in result) await fail(result.problems);
    else if ('missing' in result) await finishStep(step, { status: 'skipped', responseSummary: savedSuppliers(result.missing) });
    else await finishStep(step, { status: 'ok', sapDocNum: Number(result.code), responseSummary: { code: result.code, total: result.total, isNew: result.isNew } });
  } catch (error) {
    console.error(`Legalizations: could not create the draft of request ${requestId}:`, error);
    if (error instanceof InvoiceLockError) await fail([error.busy ? error.message : LOCK_UNAVAILABLE]);
    else await fail([`SAP no permitió crear el borrador: ${error instanceof Error ? error.message : String(error)}`]);
  } finally {
    if (sap) await sapLogout(sap).catch(() => undefined);
  }
}

const running = new Map<number, Promise<void>>();

/** Creates the draft once. When something is missing, the reason stays in the request and accounting tries again. */
export function createLegalizationDraft(requestId: number, triggeredBy: TriggeredBy): Promise<void> {
  // Two clicks at the same time share one attempt.
  const current = running.get(requestId) ?? run(requestId, triggeredBy).finally(() => running.delete(requestId));
  running.set(requestId, current);
  return current;
}

/** Request of the task that creates suppliers. Null for any other task. */
async function requestOfSupplierTask(taskRequestId: number): Promise<number | null> {
  const task = await withMssqlPool(async (pool) =>
    (await pool.request()
      .input('t', sql.Int, taskRequestId)
      .input('f', sql.NVarChar(200), PENDING_SUPPLIERS_FIELD)
      .query<{ id_request_general: number }>(`
        SELECT TOP 1 t.id_request_general
        FROM task_request_general t
        INNER JOIN task_condition_option c ON c.id_task = t.id_task
        INNER JOIN process_form_field_option o ON o.id = c.id_option
        INNER JOIN process_form_field f ON f.id = o.id_form_field AND f.field_label = @f
        WHERE t.id = @t;`)).recordset[0]
  );
  return task?.id_request_general ?? null;
}

/** Why the task that creates suppliers cannot be resolved yet. Null for any other task, and when SAP does not answer. */
async function pendingSuppliersBlock(taskRequestId: number): Promise<string | null> {
  let sap: SapSession | null = null;
  try {
    // Inside the try: every task of every process comes through here, and a problem of this check must not stop them.
    const requestId = await requestOfSupplierTask(taskRequestId);
    if (requestId === null) return null;
    const legalization = await loadLegalization(requestId);
    const company = legalization && (await companyOf(legalization.idCompany));
    if (!company) return null;
    sap = await loginLegalizationCompany(company);
    const missing: PendingSupplier[] = [];
    for (const supplier of supplierRows(legalization)) if (!(await readSupplier(sap, supplier.nit)).registered) missing.push(supplier);
    return missing.length ? stillMissingText(missing) : null;
  } catch (error) {
    console.warn(`Legalizations: could not check the suppliers of task ${taskRequestId}.`, error);
    return null;
  } finally {
    if (sap) await sapLogout(sap).catch(() => undefined);
  }
}

/**
 * Why accounting cannot resolve its task yet ("draftBeforeTask" in the configuration of the table): the payment does
 * not go on without the draft in SAP. Only in requests that the agent read: the older ones follow the flow as before.
 * An administrator may close it, for a legalization that was made directly in SAP.
 */
async function missingDraftBlock(taskRequestId: number, userId: string): Promise<string | null> {
  try {
    const task = await withMssqlPool(async (pool) =>
      (await pool.request().input('t', sql.Int, taskRequestId).input('u', sql.NVarChar(50), userId).query<{ id_request_general: number; is_admin: number }>(`
        SELECT TOP 1 t.id_request_general,
          CASE WHEN EXISTS (SELECT 1 FROM [user] a WHERE a.id = @u AND a.role IN ('admin', 'super_user')) THEN 1 ELSE 0 END AS is_admin
        FROM task_request_general t
        INNER JOIN task_process_category tpc ON tpc.id = t.id_task
        INNER JOIN process_form_field f ON f.id_process_category = tpc.id_process_category AND f.active = 1 AND f.field_type = N'table'
        WHERE t.id = @t
          AND CASE WHEN ISJSON(f.config_json) = 1 THEN JSON_VALUE(f.config_json, '$.draftBeforeTask') END = CAST(t.id_task AS NVARCHAR(12))
          AND EXISTS (SELECT 1 FROM task_request_general x WHERE x.id_request_general = t.id_request_general
                      AND CAST(x.id_task AS NVARCHAR(12)) = JSON_VALUE(f.config_json, '$.filledAtTask'));`)).recordset[0]
    );
    if (!task || Number(task.is_admin) === 1) return null;
    if (!(await loadLegalization(task.id_request_general)) || (await savedCode(task.id_request_general))) return null;
    return 'La legalización todavía no tiene borrador en SAP. Revisa en la tarjeta Legalización en SAP qué falta. Si se hizo directamente en SAP, pídele a un administrador que cierre esta tarea.';
  } catch (error) {
    console.warn(`Legalizations: could not check the draft of task ${taskRequestId}.`, error);
    return null;
  }
}

/** Why this task cannot be resolved yet. Null for the tasks that have nothing to do with a legalization. */
export async function legalizationTaskBlock(taskRequestId: number, userId: string): Promise<string | null> {
  return (await missingDraftBlock(taskRequestId, userId)) ?? (await pendingSuppliersBlock(taskRequestId));
}

/** The suppliers are in SAP: the draft that was waiting for them. Nothing for any other task. */
export async function createDraftAfterSuppliers(taskRequestId: number): Promise<void> {
  try {
    const requestId = await requestOfSupplierTask(taskRequestId);
    if (requestId !== null) await createLegalizationDraft(requestId, 'server');
  } catch (error) {
    console.error(`Legalizations: could not go on after task ${taskRequestId}:`, error);
  }
}

type Run = { action_key: string; status: string; error: string | null; response_summary: string | null };

/** Last reading and last attempt of the draft, newest first. */
async function lastRuns(requestId: number): Promise<Run[]> {
  return withMssqlPool(async (pool) =>
    (await pool.request().input('r', sql.Int, requestId).input('a', sql.NVarChar(50), CREATE_DRAFT_ACTION).input('b', sql.NVarChar(50), READ_ACTION).query<Run>(`
      SELECT l.action_key, l.status, l.error, l.response_summary FROM dbo.workflow_execution_log l
      WHERE l.id IN (SELECT MAX(id) FROM dbo.workflow_execution_log WHERE id_request_general = @r AND action_key IN (@a, @b) GROUP BY action_key)
      ORDER BY l.id DESC;`)).recordset
  );
}

/** Agent that has the reading open now. */
async function openReader(requestId: number, taskTemplateId: number): Promise<string | null> {
  const row = await withMssqlPool(async (pool) =>
    (await pool.request().input('r', sql.Int, requestId).input('t', sql.Int, taskTemplateId).query<{ name: string | null }>(`
      SELECT TOP 1 u.name FROM task_request_general t LEFT JOIN [user] u ON u.id = t.id_assigned
      WHERE t.id_request_general = @r AND t.id_task = @t AND t.id_status NOT IN (2, 3);`)).recordset[0]
  );
  return row ? (row.name?.trim() || 'El asistente') : null;
}

export async function savedCode(requestId: number): Promise<string | null> {
  const row = await withMssqlPool(async (pool) =>
    (await pool.request().input('r', sql.Int, requestId).input('a', sql.NVarChar(50), CREATE_DRAFT_ACTION).query<{ n: number }>(`
      SELECT TOP 1 sap_doc_num AS n FROM dbo.workflow_execution_log
      WHERE id_request_general = @r AND action_key = @a AND status = N'ok' AND sap_doc_num IS NOT NULL ORDER BY id DESC;`)).recordset[0]
  );
  return row ? String(row.n).padStart(10, '0') : null;
}

export interface LegalizationView {
  applies: true;
  canCreate: boolean;
  /** Name of the agent while it reads. */
  reader: string | null;
  /** What the agent had doubts about. */
  warnings: string[];
  columns: TableColumn[];
  rows: TableRow[];
  /** Sum of the invoices, and what the person asked to be paid. */
  invoicesTotal: number;
  amount: number;
  draft: { number: number; state: string | null; journal: string; total: number; lines: number; complete: boolean } | null;
  problems: string[];
  /** To create in SAP before the draft. */
  suppliers: PendingSupplier[];
}

/** What the request shows: the draft as it is in SAP now, or why there is none. */
export async function readLegalizationView({ legalization, canCreate }: LegalizationAccess): Promise<LegalizationView> {
  const { requestId, columns, rows, amount } = legalization;
  const [[last, previous], code, reader] = await Promise.all([lastRuns(requestId), savedCode(requestId), openReader(requestId, legalization.taskTemplateId)]);
  const reading = [last, previous].find((run) => run?.action_key === READ_ACTION);
  const view: LegalizationView = {
    applies: true, canCreate, reader, columns, rows, amount,
    warnings: reading?.status === 'ok' ? parseWarnings(reading.response_summary) : [],
    invoicesTotal: legalizationTotal(columns, rows),
    draft: null,
    problems: last?.status === 'error' ? (last.error ?? '').split('\n').filter(Boolean) : [],
    suppliers: last?.status === 'skipped' ? parseSavedSuppliers(last.response_summary) : [],
  };
  if (!code) return view;
  let sap: SapSession | null = null;
  try {
    const company = await companyOf(legalization.idCompany);
    if (!company) throw new Error('no SAP endpoint');
    sap = await loginLegalizationCompany(company);
    const found = await findDraft(sap, requestId, code);
    if (!found) return { ...view, problems: view.problems.length ? view.problems : [`El borrador ${Number(code)} ya no está en SAP.`] };
    return {
      ...view,
      problems: [],
      draft: { number: Number(found.code), state: DRAFT_STATES[found.state] ?? null, journal: found.journal, total: found.total, lines: found.lines, complete: Math.abs(found.linesTotal - found.total) < 1 },
    };
  } catch (error) {
    // SAP did not answer: the number is known anyway.
    console.warn(`Legalizations: could not read draft ${code} from SAP.`, error);
    return { ...view, problems: [], draft: { number: Number(code), state: null, journal: '', total: 0, lines: 0, complete: true } };
  } finally {
    if (sap) await sapLogout(sap).catch(() => undefined);
  }
}
