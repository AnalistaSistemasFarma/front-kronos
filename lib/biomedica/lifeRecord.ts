import { SgcError } from '../sgc/errors';
import type { BiomedAccess } from './access';
import {
  CHECK_RESULTS,
  CHECK_RESULT_LABELS,
  LIFE_RECORD_ACTIONS,
  LIFE_RECORD_ACTIVITY,
  SELECTABLE_MAINTENANCE_KINDS,
  MAINTENANCE_KIND_LABELS,
  MAX_CHECKLIST_ITEMS,
  historyActionLabel,
  type CheckResult,
  type ChecklistItem,
  type MaintenanceKind,
} from './lifeRecordTypes';
import { ETIQUETA_CAMPO, ETIQUETA_ESTADO, historialEquipo } from './inventario';
import type { BiomedDb, EquipoDto, EstadoEquipo, InvActor } from './inventario';
import { brandName } from '../brand/config';

/**
 * BIOMEDICAL ENGINEERING · LIFE RECORD AND MAINTENANCE (phase 3, 2026-11-23; meeting of Nicolás Rivera with
 * Juan Mora, Calidad OLP). Inside each equipment of the inventory:
 *  - the life record: intake date, useful life and how often preventive maintenance is due;
 *  - «Nuevo mantenimiento»: date, report number, kind (preventive or corrective; metrology is inside them), checklist, notes and
 *    responsible people. It is never deleted or changed: it can only be voided with a reason;
 *  - the filled forms of the equipment and its history (traceability);
 *  - «Generar reporte»: the life record as a PDF with all the traceability, on the current life-record form when
 *    Calidad enabled it in the module.
 * The life record is updated with each maintenance and each customer change (inventory history).
 */

export * from './lifeRecordTypes';

export interface MaintenanceDto {
  id: number;
  performedOn: string;
  kind: MaintenanceKind;
  reportNumber: string | null;
  checklist: ChecklistItem[];
  notes: string | null;
  responsible: string;
  nextDue: string | null;
  formRecordId: number | null;
  status: 'active' | 'voided';
  voidedBy: string | null;
  voidedAt: string | null;
  voidReason: string | null;
  createdBy: string;
  createdAt: string;
}

export interface LifeRecordSummary {
  intakeDate: string | null;
  usefulLifeYears: number | null;
  maintenanceIntervalMonths: number | null;
  /** End of useful life (intake date + useful life). */
  usefulLifeEnd: string | null;
  lastPreventive: string | null;
  /** Date scheduled by hand (single or bulk «Programar mantenimiento»); it wins over the computed date. */
  scheduledMaintenance: string | null;
  /** Next preventive maintenance: the scheduled date, else from the last preventive or, if there is none, intake + interval. */
  nextMaintenance: string | null;
  overdue: boolean;
}

export interface EquipmentFormRecordDto {
  id: number;
  code: string;
  title: string;
  activity: string;
  status: string;
  createdBy: string;
  createdAt: string;
  closedAt: string | null;
}

export interface HistoryEntryDto {
  id: number;
  action: string;
  before: Record<string, unknown> | null;
  after: Record<string, unknown> | null;
  reason: string | null;
  actor: string;
  at: string;
}

export interface LifeRecordDto {
  equipment: EquipoDto;
  summary: LifeRecordSummary;
  maintenance: MaintenanceDto[];
  formRecords: EquipmentFormRecordDto[];
  history: HistoryEntryDto[];
}

type EquipmentLifeFields = { intake_date: Date | null; useful_life_years: number | null; maintenance_interval_months: number | null; scheduled_maintenance_date?: Date | null };

const lower = (s: string) => s.trim().toLowerCase();
const isoDate = (d: Date | null | undefined) => (d ? d.toISOString().slice(0, 10) : null);

function assertCanUse(access: BiomedAccess) {
  if (!access.canUse) throw new SgcError('Sin acceso a Ingeniería biomédica.', 403);
}

const capitalize = (s: string) => `${s[0]!.toUpperCase()}${s.slice(1)}`;

/** Valid «YYYY-MM-DD» (at UTC midnight, as SQL Server stores a DATE). `label` is the Spanish field name for messages. */
export function parseDate(v: unknown, label: string, required = true): Date | null {
  const s = typeof v === 'string' ? v.trim().slice(0, 10) : '';
  if (!s) {
    if (required) throw new SgcError(`Escriba ${label}.`, 400);
    return null;
  }
  const invalid = () => new SgcError(`${capitalize(label)}: fecha inválida.`, 400);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) throw invalid();
  const d = new Date(`${s}T00:00:00.000Z`);
  if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== s) throw invalid();
  if (d.getUTCFullYear() < 1990) throw invalid();
  return d;
}

/** Today in Colombia (YYYY-MM-DD at UTC midnight). */
export function todayBogota(now: Date = new Date()): Date {
  return new Date(`${now.toLocaleDateString('en-CA', { timeZone: 'America/Bogota' })}T00:00:00.000Z`);
}

/** Adds months to a date (the day is clamped to the last day of the month: Jan 31 + 1 = Feb 28/29). */
export function addMonths(d: Date, months: number): Date {
  const y = d.getUTCFullYear();
  const m = d.getUTCMonth() + months;
  const lastDay = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  return new Date(Date.UTC(y, m, Math.min(d.getUTCDate(), lastDay)));
}

function parseInteger(v: unknown, label: string, min: number, max: number): number | null {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  if (!Number.isInteger(n) || n < min || n > max) throw new SgcError(`${label}: escriba un número entero entre ${min} y ${max}.`, 400);
  return n;
}

function optionalText(v: unknown, label: string, max: number): string | null {
  if (v === null || v === undefined) return null;
  const s = String(v).replace(/\s+/g, ' ').trim();
  if (!s) return null;
  if (s.length > max) throw new SgcError(`${label}: máximo ${max} caracteres.`, 400);
  return s;
}

export function parseChecklist(raw: unknown): ChecklistItem[] {
  if (raw === null || raw === undefined) return [];
  if (!Array.isArray(raw)) throw new SgcError('Lista de chequeo inválida.', 400);
  if (raw.length > MAX_CHECKLIST_ITEMS) throw new SgcError(`La lista de chequeo admite máximo ${MAX_CHECKLIST_ITEMS} ítems.`, 400);
  const out: ChecklistItem[] = [];
  const seen = new Set<string>();
  for (const x of raw) {
    const o = (x ?? {}) as Record<string, unknown>;
    const item = optionalText(o.item, 'Ítem de la lista de chequeo', 120);
    if (!item) continue;
    if (seen.has(item.toLowerCase())) throw new SgcError(`Ítem repetido en la lista de chequeo: ${item}.`, 400);
    seen.add(item.toLowerCase());
    const result = String(o.result ?? '') as CheckResult;
    if (!CHECK_RESULTS.includes(result)) throw new SgcError(`Marque el resultado de ${item} (OK, No OK o N/A).`, 400);
    out.push({ item, result, note: optionalText(o.note, `Nota de ${item}`, 300) });
  }
  return out;
}

function readChecklist(json: string): ChecklistItem[] {
  try {
    const v = JSON.parse(json) as unknown;
    return Array.isArray(v) ? (v as ChecklistItem[]) : [];
  } catch {
    return [];
  }
}

type MaintenanceRow = NonNullable<Awaited<ReturnType<BiomedDb['biomedMaintenance']['findFirst']>>>;
function toMaintenanceDto(m: MaintenanceRow): MaintenanceDto {
  return {
    id: m.id_biomed_maintenance,
    performedOn: isoDate(m.performed_on)!,
    kind: m.kind as MaintenanceKind,
    reportNumber: m.report_number,
    checklist: readChecklist(m.checklist_json),
    notes: m.notes,
    responsible: m.responsible,
    nextDue: isoDate(m.next_due),
    formRecordId: m.form_record_id,
    status: m.status as MaintenanceDto['status'],
    voidedBy: m.voided_by,
    voidedAt: m.voided_at?.toISOString() ?? null,
    voidReason: m.void_reason,
    createdBy: m.created_by,
    createdAt: m.created_at.toISOString(),
  };
}

/** What is computed from the life record and its (active) maintenance. */
export function summarizeLifeRecord(
  eq: EquipmentLifeFields,
  maintenance: Pick<MaintenanceDto, 'performedOn' | 'kind' | 'status' | 'nextDue'>[],
  today: Date = todayBogota()
): LifeRecordSummary {
  const preventive = maintenance.filter((m) => m.status === 'active' && m.kind === 'preventive').sort((a, b) => b.performedOn.localeCompare(a.performedOn));
  const last = preventive[0] ?? null;
  const interval = eq.maintenance_interval_months;
  let next: string | null = null;
  if (last) next = last.nextDue ?? (interval ? isoDate(addMonths(new Date(`${last.performedOn}T00:00:00.000Z`), interval)) : null);
  else if (eq.intake_date && interval) next = isoDate(addMonths(eq.intake_date, interval));
  const scheduled = isoDate(eq.scheduled_maintenance_date ?? null);
  if (scheduled) next = scheduled;
  return {
    intakeDate: isoDate(eq.intake_date),
    usefulLifeYears: eq.useful_life_years,
    maintenanceIntervalMonths: interval,
    usefulLifeEnd: eq.intake_date && eq.useful_life_years ? isoDate(addMonths(eq.intake_date, eq.useful_life_years * 12)) : null,
    lastPreventive: last?.performedOn ?? null,
    scheduledMaintenance: scheduled,
    nextMaintenance: next,
    overdue: next !== null && next < isoDate(today)!,
  };
}

async function findEquipment(db: BiomedDb, access: BiomedAccess, equipmentId: number) {
  assertCanUse(access);
  const eq = Number.isInteger(equipmentId) ? await db.biomedEquipo.findFirst({ where: { id_biomed_equipo: equipmentId, id_company: access.idCompany } }) : null;
  if (!eq) throw new SgcError('Equipo no encontrado.', 404);
  return eq;
}

async function recordEvent(db: BiomedDb, idCompany: number, equipmentId: number, action: string, actor: InvActor, after: unknown, before?: unknown, reason?: string | null) {
  await db.biomedEquipoEvento.create({
    data: {
      id_company: idCompany,
      id_biomed_equipo: equipmentId,
      accion: action,
      antes: before === undefined ? null : JSON.stringify(before),
      despues: JSON.stringify(after),
      justificacion: reason ?? null,
      actor_email: lower(actor.email),
      ip: actor.ip ?? null,
    },
  });
}

export async function getLifeRecord(db: BiomedDb, access: BiomedAccess, equipmentId: number): Promise<LifeRecordDto> {
  const eq = await findEquipment(db, access, equipmentId);
  const [h, rows, records] = await Promise.all([
    historialEquipo(db, access, equipmentId),
    db.biomedMaintenance.findMany({ where: { id_company: access.idCompany, equipment_id: equipmentId }, orderBy: [{ performed_on: 'desc' }, { id_biomed_maintenance: 'desc' }], take: 500 }),
    db.biomedRegistro.findMany({ where: { id_company: access.idCompany, equipment_id: equipmentId }, orderBy: { id_biomed_registro: 'desc' }, take: 300, include: { formato: true } }),
  ]);
  const docs = records.length
    ? new Map((await db.sgcDocument.findMany({ where: { id_document: { in: [...new Set(records.map((r) => r.id_document))] } }, select: { id_document: true, code: true, title: true } })).map((d) => [d.id_document, d]))
    : new Map<number, { code: string; title: string }>();
  const maintenance = rows.map(toMaintenanceDto);
  return {
    equipment: h.equipo,
    summary: summarizeLifeRecord(eq, maintenance),
    maintenance,
    formRecords: records.map((r) => ({
      id: r.id_biomed_registro,
      code: docs.get(r.id_document)?.code ?? '—',
      title: docs.get(r.id_document)?.title ?? '—',
      activity: r.formato.actividad,
      status: r.estado,
      createdBy: r.created_by,
      createdAt: r.created_at.toISOString(),
      closedAt: r.closed_at?.toISOString() ?? null,
    })),
    history: h.historial.map((x) => ({ id: x.id, action: x.accion, before: x.antes, after: x.despues, reason: x.justificacion, actor: x.actor, at: x.at })),
  };
}

/** Life record data (intake date, useful life, interval): a reason is required when a value already written changes. */
export async function saveLifeRecord(db: BiomedDb, access: BiomedAccess, equipmentId: number, input: Record<string, unknown>, actor: InvActor) {
  const eq = await findEquipment(db, access, equipmentId);
  const incoming: Partial<Record<keyof EquipmentLifeFields, Date | number | null>> = {};
  if ('intakeDate' in input) incoming.intake_date = parseDate(input.intakeDate, 'la fecha de ingreso', false);
  if ('usefulLifeYears' in input) incoming.useful_life_years = parseInteger(input.usefulLifeYears, 'Vida útil (años)', 1, 50);
  if ('maintenanceIntervalMonths' in input) incoming.maintenance_interval_months = parseInteger(input.maintenanceIntervalMonths, 'Periodicidad del mantenimiento (meses)', 1, 120);
  if (incoming.intake_date instanceof Date && incoming.intake_date > todayBogota()) throw new SgcError('La fecha de ingreso no puede ser futura.', 400);
  const current: Record<string, string | number | null> = { intake_date: isoDate(eq.intake_date), useful_life_years: eq.useful_life_years, maintenance_interval_months: eq.maintenance_interval_months };
  const before: Record<string, unknown> = {};
  const after: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(incoming)) {
    const nv = v instanceof Date ? isoDate(v) : v;
    if ((current[k] ?? null) !== (nv ?? null)) {
      before[k] = current[k] ?? null;
      after[k] = nv;
    }
  }
  if (Object.keys(after).length === 0) return { changed: false };
  const changesWrittenValue = Object.keys(after).some((k) => before[k] !== null);
  const reason = typeof input.reason === 'string' ? input.reason.trim() : '';
  if (changesWrittenValue && reason.length < 5) throw new SgcError('Escriba por qué cambia la hoja de vida (queda en el historial).', 400);
  await db.biomedEquipo.update({
    where: { id_biomed_equipo: eq.id_biomed_equipo },
    data: { ...Object.fromEntries(Object.keys(after).map((k) => [k, incoming[k as keyof EquipmentLifeFields]])), updated_by: lower(actor.email), updated_at: new Date() },
  });
  await recordEvent(db, access.idCompany, eq.id_biomed_equipo, LIFE_RECORD_ACTIONS.lifeRecord, actor, after, before, reason ? reason.slice(0, 1000) : null);
  return { changed: true };
}

/** The person registering the maintenance is its responsible (2026-11-30, Calidad OLP): «Name · email» from the session. */
export async function actorDisplayName(db: BiomedDb, email: string): Promise<string> {
  const e = lower(email);
  const user = await db.user.findFirst({ where: { email: e }, select: { name: true } });
  const name = user?.name?.trim();
  return (name ? `${name} · ${e}` : e).slice(0, 500);
}

export interface MaintenanceFields {
  performedOn: Date;
  kind: MaintenanceKind;
  checklist: ChecklistItem[];
  notes: string | null;
  reportNumber: string | null;
}

/** Validates the fields shared by a single and a bulk maintenance. */
export function parseMaintenanceFields(input: Record<string, unknown>): MaintenanceFields {
  const performedOn = parseDate(input.performedOn, 'la fecha del mantenimiento')!;
  if (performedOn > todayBogota()) throw new SgcError('La fecha del mantenimiento no puede ser futura.', 400);
  const kind = String(input.kind ?? '') as MaintenanceKind;
  if (!(SELECTABLE_MAINTENANCE_KINDS as readonly string[]).includes(kind)) throw new SgcError('Elija el tipo de mantenimiento (preventivo o correctivo). Las pruebas metrológicas van dentro del mantenimiento.', 400);
  return {
    performedOn,
    kind,
    checklist: parseChecklist(input.checklist),
    notes: optionalText(input.notes, 'Observaciones', 2000),
    reportNumber: optionalText(input.reportNumber, 'Número de reporte', 50),
  };
}

type EquipmentRow = Awaited<ReturnType<typeof findEquipment>>;

/** Writes one maintenance of one equipment and its history event; a preventive clears the hand-scheduled date. */
export async function insertMaintenance(
  db: BiomedDb,
  idCompany: number,
  eq: Pick<EquipmentRow, 'id_biomed_equipo' | 'maintenance_interval_months' | 'scheduled_maintenance_date'>,
  f: MaintenanceFields,
  responsible: string,
  formRecordId: number | null,
  actor: InvActor,
  bulkId: string | null = null
) {
  const nextDue = f.kind === 'preventive' && eq.maintenance_interval_months ? addMonths(f.performedOn, eq.maintenance_interval_months) : null;
  const row = await db.biomedMaintenance.create({
    data: {
      id_company: idCompany,
      equipment_id: eq.id_biomed_equipo,
      performed_on: f.performedOn,
      kind: f.kind,
      report_number: f.reportNumber,
      checklist_json: JSON.stringify(f.checklist),
      notes: f.notes,
      responsible,
      next_due: nextDue,
      form_record_id: formRecordId,
      created_by: lower(actor.email),
    },
  });
  if (f.kind === 'preventive' && eq.scheduled_maintenance_date) {
    await db.biomedEquipo.update({ where: { id_biomed_equipo: eq.id_biomed_equipo }, data: { scheduled_maintenance_date: null, scheduled_engineer_email: null } });
  }
  const notOk = f.checklist.filter((c) => c.result === 'not_ok').map((c) => c.item);
  await recordEvent(db, idCompany, eq.id_biomed_equipo, LIFE_RECORD_ACTIONS.maintenance, actor, {
    maintenanceId: row.id_biomed_maintenance,
    kind: f.kind,
    performedOn: isoDate(f.performedOn),
    reportNumber: f.reportNumber,
    responsible,
    ...(notOk.length ? { notOk } : {}),
    ...(nextDue ? { nextDue: isoDate(nextDue) } : {}),
    ...(bulkId ? { bulkId } : {}),
  });
  return { id: row.id_biomed_maintenance, nextDue: isoDate(nextDue) };
}

/** Records a maintenance (preventive, corrective or metrological) and updates the life record. */
export async function createMaintenance(db: BiomedDb, access: BiomedAccess, equipmentId: number, input: Record<string, unknown>, actor: InvActor) {
  const eq = await findEquipment(db, access, equipmentId);
  const fields = parseMaintenanceFields(input);
  let formRecordId: number | null = null;
  if (input.formRecordId !== null && input.formRecordId !== undefined && input.formRecordId !== '') {
    formRecordId = Number(input.formRecordId);
    const rec = Number.isInteger(formRecordId) ? await db.biomedRegistro.findFirst({ where: { id_biomed_registro: formRecordId, id_company: access.idCompany }, select: { equipment_id: true } }) : null;
    if (!rec || (rec.equipment_id !== null && rec.equipment_id !== eq.id_biomed_equipo)) throw new SgcError('El formato diligenciado no es de este equipo.', 400);
  }
  const responsible = await actorDisplayName(db, actor.email);
  const result = await insertMaintenance(db, access.idCompany, eq, fields, responsible, formRecordId, actor);
  if (formRecordId !== null) await db.biomedRegistro.updateMany({ where: { id_biomed_registro: formRecordId, id_company: access.idCompany, equipment_id: null }, data: { equipment_id: eq.id_biomed_equipo } });
  return result;
}

/** A maintenance is never deleted: it is voided with its reason (kept in the history). */
export async function voidMaintenance(db: BiomedDb, access: BiomedAccess, equipmentId: number, maintenanceId: number, input: { reason?: unknown }, actor: InvActor) {
  const eq = await findEquipment(db, access, equipmentId);
  const m = Number.isInteger(maintenanceId)
    ? await db.biomedMaintenance.findFirst({ where: { id_biomed_maintenance: maintenanceId, id_company: access.idCompany, equipment_id: eq.id_biomed_equipo } })
    : null;
  if (!m) throw new SgcError('Mantenimiento no encontrado.', 404);
  if (m.status === 'voided') throw new SgcError('El mantenimiento ya está anulado.', 409);
  const reason = typeof input.reason === 'string' ? input.reason.trim() : '';
  if (reason.length < 5) throw new SgcError('Escriba el motivo de la anulación (mínimo 5 caracteres).', 400);
  await db.biomedMaintenance.update({
    where: { id_biomed_maintenance: m.id_biomed_maintenance },
    data: { status: 'voided', voided_by: lower(actor.email), voided_at: new Date(), void_reason: reason.slice(0, 1000) },
  });
  await recordEvent(db, access.idCompany, eq.id_biomed_equipo, LIFE_RECORD_ACTIONS.maintenanceVoided, actor, { maintenanceId: m.id_biomed_maintenance, kind: m.kind, performedOn: isoDate(m.performed_on) }, undefined, reason.slice(0, 1000));
  return { voided: true };
}

// ── PDF report ─────────────────────────────────────────────────────────────

const esc = (v: unknown) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] as string);
const formatDate = (s: string | null) => (s ? s.split('-').reverse().join('/') : '—');
const formatDateTime = (s: string) => new Date(s).toLocaleString('es-CO', { timeZone: 'America/Bogota', dateStyle: 'short', timeStyle: 'short' });

export interface LifeRecordForm {
  code: string;
  title: string;
  version: number;
}

/** Current life-record form enabled in the module (its code and version go on the report). */
export async function findLifeRecordForm(db: BiomedDb, idCompany: number): Promise<LifeRecordForm | null> {
  const f = await db.biomedFormato.findFirst({ where: { id_company: idCompany, actividad: LIFE_RECORD_ACTIVITY, is_active: true }, orderBy: { id_biomed_formato: 'asc' } });
  if (!f) return null;
  const doc = await db.sgcDocument.findUnique({ where: { id_document: f.id_document }, select: { code: true, title: true, status: true, current_version_id: true } });
  if (!doc || doc.status !== 'vigente' || !doc.current_version_id) return null;
  const v = await db.sgcDocumentVersion.findUnique({ where: { id_document_version: doc.current_version_id }, select: { version_number: true } });
  return { code: doc.code, title: doc.title, version: v?.version_number ?? 0 };
}

export function lifeRecordHtml(h: LifeRecordDto, form: LifeRecordForm | null, meta: { companyName: string; generatedBy: string; generatedAt: Date }): string {
  const e = h.equipment;
  const s = h.summary;
  const dataRow = (k: string, v: unknown) => `<tr><th>${esc(k)}</th><td>${esc(v === null || v === undefined || v === '' ? '—' : v)}</td></tr>`;
  const data = [
    [ETIQUETA_CAMPO.equipo, e.equipo],
    [ETIQUETA_CAMPO.marca, e.marca],
    [ETIQUETA_CAMPO.modelo, e.modelo],
    [ETIQUETA_CAMPO.serie, e.serie],
    [ETIQUETA_CAMPO.codigo_interno, e.codigoInterno],
    [ETIQUETA_CAMPO.clasificacion_riesgo, e.clasificacionRiesgo],
    [ETIQUETA_CAMPO.registro_sanitario, e.registroSanitario],
    [ETIQUETA_CAMPO.software_version, e.softwareVersion],
    ['Estado', ETIQUETA_ESTADO[e.estado as EstadoEquipo] ?? e.estado],
    ...(e.estado === 'devuelto' ? [['Devolución', [e.returnReason, e.returnedFromCustomer].filter(Boolean).join(' · ')]] : []),
    ['Ubicación', [e.cliente, e.sede, e.ciudad].filter(Boolean).join(' · ')],
    ['Fecha de ingreso', formatDate(s.intakeDate)],
    ['Vida útil', s.usefulLifeYears ? `${s.usefulLifeYears} año(s) · hasta ${formatDate(s.usefulLifeEnd)}` : null],
    ['Mantenimiento preventivo', s.maintenanceIntervalMonths ? `cada ${s.maintenanceIntervalMonths} mes(es)` : null],
    ['Último preventivo', formatDate(s.lastPreventive)],
    ['Próximo preventivo', `${formatDate(s.nextMaintenance)}${s.overdue ? ' (vencido)' : ''}`],
  ];
  const maintenanceRows = h.maintenance
    .map(
      (m) => `<tr class="${m.status === 'voided' ? 'voided' : ''}">
  <td>${esc(formatDate(m.performedOn))}</td><td>${esc(MAINTENANCE_KIND_LABELS[m.kind])}</td><td>${esc(m.reportNumber ?? '—')}</td>
  <td>${m.checklist.length ? m.checklist.map((c) => `${esc(c.item)}: <b>${esc(CHECK_RESULT_LABELS[c.result])}</b>${c.note ? ` (${esc(c.note)})` : ''}`).join('<br>') : '—'}</td>
  <td>${esc(m.notes ?? '—')}${m.status === 'voided' ? `<br><i>Anulado: ${esc(m.voidReason)}</i>` : ''}</td><td>${esc(m.responsible)}</td></tr>`
    )
    .join('');
  const historyRows = h.history
    .map((x) => `<tr><td>${esc(formatDateTime(x.at))}</td><td>${esc(historyActionLabel(x.action))}</td><td>${esc(x.reason ?? '')}</td><td>${esc(x.actor)}</td></tr>`)
    .join('');
  const formRows = h.formRecords.map((r) => `<tr><td>${esc(r.code)}</td><td>${esc(r.activity)}</td><td>${esc(r.status)}</td><td>${esc(formatDateTime(r.createdAt))}</td><td>${esc(r.createdBy)}</td></tr>`).join('');
  return `<!doctype html><html lang="es"><head><meta charset="utf-8"><title>Hoja de vida ${esc(e.serie)}</title><style>
@page { size: A4; margin: 1.6cm 1.5cm; }
body { font-family: Calibri, 'Segoe UI', Arial, sans-serif; font-size: 9.5pt; color: #1a1a1a; margin: 0; }
.header { display: flex; justify-content: space-between; align-items: flex-end; border-bottom: 2px solid #005EA8; padding-bottom: 6pt; margin-bottom: 10pt; }
.header h1 { font-size: 15pt; margin: 0; color: #005EA8; } .header .meta { text-align: right; font-size: 8.5pt; color: #444; }
h2 { font-size: 11pt; color: #005EA8; margin: 14pt 0 5pt; }
table { border-collapse: collapse; width: 100%; } th, td { border: 1px solid #bbb; padding: 3pt 5pt; text-align: left; vertical-align: top; }
th { background: #f0f4f8; font-weight: 600; } table.data th { width: 32%; }
tr.voided td { color: #888; text-decoration: line-through; } tr.voided td i { text-decoration: none; }
thead { display: table-header-group; } tr { break-inside: avoid; }
.footer { margin-top: 14pt; font-size: 8pt; color: #666; }
</style></head><body>
<div class="header"><div><h1>Hoja de vida del equipo</h1><div>${esc(e.equipo)} · Serie ${esc(e.serie)}</div></div>
<div class="meta">${esc(meta.companyName)}<br>${form ? `Formato ${esc(form.code)} · V${form.version}` : 'Reporte del sistema (sin formato de hoja de vida habilitado)'}</div></div>
<h2>Datos del equipo</h2><table class="data">${data.map(([k, v]) => dataRow(String(k), v)).join('')}</table>
<h2>Registro histórico de mantenimientos</h2>
${h.maintenance.length ? `<table><thead><tr><th>Fecha</th><th>Tipo</th><th>Reporte</th><th>Lista de chequeo</th><th>Observaciones</th><th>Responsables</th></tr></thead><tbody>${maintenanceRows}</tbody></table>` : '<p>Sin mantenimientos registrados.</p>'}
<h2>Formatos diligenciados</h2>
${h.formRecords.length ? `<table><thead><tr><th>Formato</th><th>Actividad</th><th>Estado</th><th>Fecha</th><th>Diligenció</th></tr></thead><tbody>${formRows}</tbody></table>` : '<p>Sin formatos diligenciados ligados al equipo.</p>'}
<h2>Trazabilidad (ubicación y cambios)</h2>
${h.history.length ? `<table><thead><tr><th>Fecha</th><th>Acción</th><th>Justificación</th><th>Quién</th></tr></thead><tbody>${historyRows}</tbody></table>` : '<p>Sin movimientos.</p>'}
<div class="footer">Generado desde ${brandName()} por ${esc(meta.generatedBy)} el ${esc(formatDateTime(meta.generatedAt.toISOString()))}. Impreso o descargado fuera del sistema es copia no controlada.</div>
</body></html>`;
}

// ── Maintenance schedule (2026-11-26) ──────────────────────────────────────

export interface MaintenanceScheduleItem {
  id: number;
  serial: string;
  equipment: string;
  model: string | null;
  customer: string | null;
  status: EstadoEquipo;
  nextDue: string;
  overdue: boolean;
  /** True when the date was scheduled by hand (single or bulk). */
  scheduled: boolean;
  intervalMonths: number | null;
  /** 2026-12-15: responsible engineer (email) and the regulatory limit (never move the date past it). */
  engineerEmail: string | null;
  dueLimit: string | null;
}

/**
 * Preventive maintenance schedule (Calidad OLP asked for a small table with the dates when each equipment is due):
 * equipment with an interval or a scheduled date and its next preventive (scheduled, else from the last preventive or the
 * intake), overdue first.
 * With `year`, only those due in that year (or already overdue).
 */
export async function maintenanceSchedule(db: BiomedDb, access: BiomedAccess, year: number | null = null): Promise<MaintenanceScheduleItem[]> {
  assertCanUse(access);
  const equipment = await db.biomedEquipo.findMany({
    where: { id_company: access.idCompany, OR: [{ maintenance_interval_months: { not: null } }, { scheduled_maintenance_date: { not: null } }] },
    select: {
      id_biomed_equipo: true,
      serie: true,
      equipo: true,
      modelo: true,
      cliente: true,
      estado: true,
      intake_date: true,
      useful_life_years: true,
      maintenance_interval_months: true,
      scheduled_maintenance_date: true,
      scheduled_engineer_email: true,
    },
    take: 20000,
  });
  if (!equipment.length) return [];
  const ids = equipment.map((e) => e.id_biomed_equipo);
  const lastPreventive = new Map<number, { performedOn: Date; nextDue: Date | null }>();
  for (let i = 0; i < ids.length; i += 1000) {
    const rows = await db.biomedMaintenance.findMany({
      where: { id_company: access.idCompany, equipment_id: { in: ids.slice(i, i + 1000) }, kind: 'preventive', status: 'active' },
      select: { equipment_id: true, performed_on: true, next_due: true },
      orderBy: { performed_on: 'desc' },
    });
    for (const r of rows) if (!lastPreventive.has(r.equipment_id)) lastPreventive.set(r.equipment_id, { performedOn: r.performed_on, nextDue: r.next_due });
  }
  const today = todayBogota();
  const out: MaintenanceScheduleItem[] = [];
  for (const e of equipment) {
    const last = lastPreventive.get(e.id_biomed_equipo);
    const s = summarizeLifeRecord(e, last ? [{ performedOn: isoDate(last.performedOn)!, kind: 'preventive', status: 'active', nextDue: isoDate(last.nextDue) }] : [], today);
    if (!s.nextMaintenance) continue;
    if (year && !s.overdue && !s.nextMaintenance.startsWith(String(year))) continue;
    out.push({
      id: e.id_biomed_equipo,
      serial: e.serie,
      equipment: e.equipo,
      model: e.modelo,
      customer: e.cliente,
      status: e.estado as EstadoEquipo,
      nextDue: s.nextMaintenance,
      overdue: s.overdue,
      scheduled: s.scheduledMaintenance !== null,
      intervalMonths: e.maintenance_interval_months,
      engineerEmail: e.scheduled_engineer_email,
      dueLimit: summarizeLifeRecord({ ...e, scheduled_maintenance_date: null }, last ? [{ performedOn: isoDate(last.performedOn)!, kind: 'preventive', status: 'active', nextDue: isoDate(last.nextDue) }] : [], today).nextMaintenance,
    });
  }
  return out.sort((a, b) => Number(b.overdue) - Number(a.overdue) || a.nextDue.localeCompare(b.nextDue));
}
