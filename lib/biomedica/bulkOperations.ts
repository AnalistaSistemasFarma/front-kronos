import { randomUUID } from 'node:crypto';
import JSZip from 'jszip';
import { SgcError } from '../sgc/errors';
import type { BiomedAccess } from './access';
import type { BiomedDb, InvActor } from './inventario';
import {
  LIFE_RECORD_ACTIONS,
  actorDisplayName,
  findLifeRecordForm,
  getLifeRecord,
  addMonths,
  insertMaintenance,
  lifeRecordHtml,
  parseDate,
  parseMaintenanceFields,
} from './lifeRecord';
import type { SheetColumn, SheetRow } from './sheetImport';
import type { SgcEmailMessage, SgcMailer } from '../sgc/email';
import { biomedEngineerEmails } from './returns';
import { brandText } from '../brand/config';

/**
 * BIOMEDICAL ENGINEERING · BULK OPERATIONS (2026-11-30; Calidad OLP meeting): with 6,128 pumps nothing can be done one
 * by one.
 *  - Bulk maintenance: several equipment attended in the same visit get the same maintenance in one step.
 *  - Bulk scheduling: a maintenance date for many equipment at once, by selection or by an Excel file (serial + date).
 *  - Bulk life records: the life record PDF of each selected equipment in a ZIP, by customer / delivery point / serial,
 *    ready to send with a delivery.
 * The responsible of a maintenance is always the person in the session (no list to keep up to date).
 * 2026-12-15 (CCAA meeting): scheduling is for the module administrators; each scheduled maintenance can name the
 * responsible engineer (notified by email), a change needs a reason and no date goes past the regulatory limit.
 */

export const MAX_BULK_EQUIPMENT = 500;
export const MAX_ZIP_EQUIPMENT = 100;

const lower = (s: string) => s.trim().toLowerCase();
const isoDate = (d: Date | null | undefined) => (d ? d.toISOString().slice(0, 10) : null);

function assertCanUse(access: BiomedAccess) {
  if (!access.canUse) throw new SgcError('Sin acceso a Ingeniería biomédica.', 403);
}

/** Positive integer ids, without duplicates, up to `max`. */
export function parseEquipmentIds(raw: unknown, max: number): number[] {
  const ids = Array.isArray(raw) ? [...new Set(raw.map((x) => Number(x)).filter((n) => Number.isInteger(n) && n > 0))] : [];
  if (!ids.length) throw new SgcError('Seleccione al menos un equipo.', 400);
  if (ids.length > max) throw new SgcError(`Seleccione máximo ${max} equipos por vez.`, 400);
  return ids;
}

async function equipmentOf(db: BiomedDb, access: BiomedAccess, ids: number[]) {
  const rows = await db.biomedEquipo.findMany({
    where: { id_company: access.idCompany, id_biomed_equipo: { in: ids } },
    select: { id_biomed_equipo: true, serie: true, maintenance_interval_months: true, scheduled_maintenance_date: true, cliente: true, sede: true, estado: true },
  });
  if (rows.length !== ids.length) throw new SgcError('Algún equipo seleccionado ya no está en el inventario: actualice la lista.', 409);
  return rows;
}

// ── Bulk maintenance ───────────────────────────────────────────────────────

/** The same maintenance (date, kind, report, checklist, notes) for several equipment; the responsible is the session user. */
export async function createBulkMaintenance(db: BiomedDb, access: BiomedAccess, input: Record<string, unknown>, actor: InvActor) {
  assertCanUse(access);
  const ids = parseEquipmentIds(input.equipmentIds, MAX_BULK_EQUIPMENT);
  const fields = parseMaintenanceFields(input);
  const equipment = await equipmentOf(db, access, ids);
  const responsible = await actorDisplayName(db, actor.email);
  const bulkId = randomUUID().slice(0, 18);
  await db.$transaction(
    async (tx) => {
      for (const eq of equipment) await insertMaintenance(tx as unknown as BiomedDb, access.idCompany, eq, fields, responsible, null, actor, bulkId);
    },
    { timeout: 120_000, maxWait: 10_000 }
  );
  return { created: equipment.length, bulkId };
}

// ── Bulk scheduling ────────────────────────────────────────────────────────

function parseInterval(v: unknown): number | null {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  if (!Number.isInteger(n) || n < 1 || n > 120) throw new SgcError('Periodicidad del mantenimiento: escriba un número entero entre 1 y 120 meses.', 400);
  return n;
}

export interface ScheduleChange {
  equipmentId: number;
  serial: string;
  scheduledOn: Date;
  intervalMonths: number | null;
  /** Responsible engineer (email); undefined keeps the current one. */
  engineerEmail?: string | null;
}

/** 2026-12-15 (CCAA meeting): only the module administrators schedule, reschedule or reassign maintenance. */
function assertCanAdmin(access: BiomedAccess) {
  assertCanUse(access);
  if (!access.canAdmin) throw new SgcError('Solo los administradores del módulo programan o reprograman mantenimientos.', 403);
}

/**
 * The regulatory limit of each equipment: its next preventive computed from the last preventive (or the intake) and the
 * interval, without the hand-scheduled date. A maintenance can be brought forward, never moved past this date.
 */
export async function maintenanceDueLimits(
  db: BiomedDb,
  idCompany: number,
  equipment: { id_biomed_equipo: number; intake_date: Date | null; maintenance_interval_months: number | null }[],
  intervalOverride: number | null = null
): Promise<Map<number, string | null>> {
  const ids = equipment.map((e) => e.id_biomed_equipo);
  const last = new Map<number, { performedOn: Date; nextDue: Date | null }>();
  for (let i = 0; i < ids.length; i += 1000) {
    const rows = await db.biomedMaintenance.findMany({
      where: { id_company: idCompany, equipment_id: { in: ids.slice(i, i + 1000) }, kind: 'preventive', status: 'active' },
      select: { equipment_id: true, performed_on: true, next_due: true },
      orderBy: { performed_on: 'desc' },
    });
    for (const r of rows) if (!last.has(r.equipment_id)) last.set(r.equipment_id, { performedOn: r.performed_on, nextDue: r.next_due });
  }
  const out = new Map<number, string | null>();
  for (const e of equipment) {
    const interval = intervalOverride ?? e.maintenance_interval_months;
    const l = last.get(e.id_biomed_equipo);
    let limit: Date | null = null;
    if (l) limit = l.nextDue ?? (interval ? addMonths(l.performedOn, interval) : null);
    else if (e.intake_date && interval) limit = addMonths(e.intake_date, interval);
    out.set(e.id_biomed_equipo, isoDate(limit));
  }
  return out;
}

/** Email of a biomedical engineer of the company (the responsible of a maintenance), or null to leave it empty. */
async function parseEngineer(db: BiomedDb, idCompany: number, raw: unknown): Promise<string | null | undefined> {
  if (raw === undefined) return undefined;
  const email = typeof raw === 'string' ? lower(raw) : '';
  if (!email) return null;
  const engineers = await biomedEngineerEmails(db, idCompany);
  if (!engineers.includes(email)) throw new SgcError(`${email} no es ingeniero biomédico de la empresa (permiso del módulo).`, 400);
  return email;
}

function parseReason(raw: unknown): string | null {
  const s = typeof raw === 'string' ? raw.trim() : '';
  return s ? s.slice(0, 1000) : null;
}

export interface ScheduleNotice {
  to: string;
  kind: 'assigned' | 'removed';
  items: { serial: string; scheduledOn: string }[];
}

async function writeSchedule(db: BiomedDb, access: BiomedAccess, changes: ScheduleChange[], actor: InvActor, source: string, reasonRaw: unknown, mailer?: SgcMailer) {
  const email = lower(actor.email);
  const now = new Date();
  const batch = randomUUID().slice(0, 18);
  const ids = changes.map((c) => c.equipmentId);
  const current = new Map<number, { id_biomed_equipo: number; intake_date: Date | null; maintenance_interval_months: number | null; scheduled_maintenance_date: Date | null; scheduled_engineer_email: string | null }>();
  for (let i = 0; i < ids.length; i += 1000) {
    const rows = await db.biomedEquipo.findMany({
      where: { id_company: access.idCompany, id_biomed_equipo: { in: ids.slice(i, i + 1000) } },
      select: { id_biomed_equipo: true, intake_date: true, maintenance_interval_months: true, scheduled_maintenance_date: true, scheduled_engineer_email: true },
    });
    for (const r of rows) current.set(r.id_biomed_equipo, r);
  }
  // Never past the regulatory date (with the new interval when it changes).
  const limits = new Map<number, string | null>();
  for (const c of changes) {
    const e = current.get(c.equipmentId);
    if (e) for (const [k, v] of await maintenanceDueLimits(db, access.idCompany, [e], c.intervalMonths)) limits.set(k, v);
  }
  const late = changes.filter((c) => {
    const limit = limits.get(c.equipmentId);
    return limit && isoDate(c.scheduledOn)! > limit;
  });
  if (late.length) {
    const ex = late.slice(0, 5).map((c) => `${c.serial} (máximo ${limits.get(c.equipmentId)})`).join(', ');
    throw new SgcError(`La fecha pasa la fecha máxima del mantenimiento en ${late.length} equipo(s): ${ex}${late.length > 5 ? '…' : ''}. Se puede adelantar, no atrasar.`, 400);
  }
  // Changing a date or a responsible already set needs a reason (it stays in the history).
  const reason = parseReason(reasonRaw);
  const changesExisting = changes.some((c) => {
    const e = current.get(c.equipmentId);
    if (!e) return false;
    const dateChanged = e.scheduled_maintenance_date !== null && isoDate(e.scheduled_maintenance_date) !== isoDate(c.scheduledOn);
    const engineerChanged = c.engineerEmail !== undefined && e.scheduled_engineer_email !== null && e.scheduled_engineer_email !== c.engineerEmail;
    return dateChanged || engineerChanged;
  });
  if (changesExisting && (!reason || reason.length < 5)) throw new SgcError('Escriba la justificación de la reprogramación (queda en la hoja de vida).', 400);

  const assigned = new Map<string, ScheduleNotice['items']>();
  const removed = new Map<string, ScheduleNotice['items']>();
  await db.$transaction(
    async (tx) => {
      for (const c of changes) {
        const found = current.get(c.equipmentId);
        // A copy: the values before the change (for the history and the notices).
        const e = found ? { ...found } : undefined;
        const engineer = c.engineerEmail === undefined ? (e?.scheduled_engineer_email ?? null) : c.engineerEmail;
        await tx.biomedEquipo.update({
          where: { id_biomed_equipo: c.equipmentId },
          data: {
            scheduled_maintenance_date: c.scheduledOn,
            ...(c.engineerEmail !== undefined ? { scheduled_engineer_email: c.engineerEmail } : {}),
            ...(c.intervalMonths ? { maintenance_interval_months: c.intervalMonths } : {}),
            updated_by: email,
            updated_at: now,
          },
        });
        await tx.biomedEquipoEvento.create({
          data: {
            id_company: access.idCompany,
            id_biomed_equipo: c.equipmentId,
            accion: LIFE_RECORD_ACTIONS.maintenanceScheduled,
            antes: e?.scheduled_maintenance_date || e?.scheduled_engineer_email ? JSON.stringify({ scheduledOn: isoDate(e.scheduled_maintenance_date), engineer: e.scheduled_engineer_email }) : null,
            despues: JSON.stringify({ scheduledOn: isoDate(c.scheduledOn), engineer, limit: limits.get(c.equipmentId) ?? null, ...(c.intervalMonths ? { intervalMonths: c.intervalMonths } : {}), source, batch }),
            justificacion: reason,
            actor_email: email,
            ip: actor.ip ?? null,
          },
        });
        const item = { serial: c.serial, scheduledOn: isoDate(c.scheduledOn)! };
        if (engineer && (engineer !== e?.scheduled_engineer_email || isoDate(e?.scheduled_maintenance_date) !== item.scheduledOn)) assigned.set(engineer, [...(assigned.get(engineer) ?? []), item]);
        if (e?.scheduled_engineer_email && engineer !== e.scheduled_engineer_email) removed.set(e.scheduled_engineer_email, [...(removed.get(e.scheduled_engineer_email) ?? []), item]);
      }
    },
    { timeout: 120_000, maxWait: 10_000 }
  );
  const notices: ScheduleNotice[] = [
    ...[...assigned].map(([to, items]) => ({ to, kind: 'assigned' as const, items })),
    ...[...removed].map(([to, items]) => ({ to, kind: 'removed' as const, items })),
  ];
  let notified = 0;
  if (mailer && notices.length) {
    const sent = await mailer(notices.map((n) => scheduleNoticeMessage(n, access.companyName, email, reason))).catch(() => []);
    notified = sent.filter((x) => x.ok).length;
  }
  return { scheduled: changes.length, batch, notices: notices.length, notified };
}

/** Email to the responsible engineer: maintenance assigned (or rescheduled) or taken away. */
export function scheduleNoticeMessage(n: ScheduleNotice, companyName: string, actorEmail: string, reason: string | null): SgcEmailMessage {
  const list = n.items.slice(0, 40).map((i) => `${i.serial} · ${i.scheduledOn}`).join(', ');
  return {
    to: n.to,
    title: n.kind === 'assigned' ? `Mantenimientos asignados · ${n.items.length} equipo(s)` : `Mantenimientos reasignados a otra persona · ${n.items.length} equipo(s)`,
    rows: [
      { label: 'Empresa', value: companyName },
      { label: 'Equipos y fechas', value: n.items.length > 40 ? `${list}… (+${n.items.length - 40})` : list },
      { label: 'Justificación', value: reason ?? 'Programación nueva' },
      { label: 'Programó', value: actorEmail },
    ],
    outro: n.kind === 'assigned' ? brandText('Consulte el cronograma de mantenimiento en SynerLink · Ingeniería biomédica.') : 'Estos mantenimientos ya no están a su cargo.',
  };
}

/** «Programar mantenimiento» for the selected equipment: one date, optionally the interval and the responsible engineer. */
export async function scheduleMaintenance(db: BiomedDb, access: BiomedAccess, input: Record<string, unknown>, actor: InvActor, mailer?: SgcMailer) {
  assertCanAdmin(access);
  const ids = parseEquipmentIds(input.equipmentIds, MAX_BULK_EQUIPMENT);
  const scheduledOn = parseDate(input.scheduledOn, 'la fecha programada')!;
  const intervalMonths = parseInterval(input.intervalMonths);
  const engineerEmail = await parseEngineer(db, access.idCompany, input.engineerEmail);
  const equipment = await equipmentOf(db, access, ids);
  return writeSchedule(
    db,
    access,
    equipment.map((e) => ({ equipmentId: e.id_biomed_equipo, serial: e.serie, scheduledOn, intervalMonths, engineerEmail })),
    actor,
    'selection',
    input.reason,
    mailer
  );
}

export type ScheduleColumn = 'serial' | 'scheduledOn' | 'intervalMonths' | 'engineer';
export const SCHEDULE_COLUMNS: SheetColumn<ScheduleColumn>[] = [
  { key: 'serial', header: 'SERIE', aliases: ['SERIAL', 'NO SERIE'], required: true, help: 'Serie del equipo, tal como está en el inventario.', width: 22 },
  { key: 'scheduledOn', header: 'FECHA PROGRAMADA', aliases: ['FECHA', 'FECHA MANTENIMIENTO'], required: true, help: 'Fecha del mantenimiento, en formato fecha de Excel o AAAA-MM-DD.', width: 18 },
  { key: 'intervalMonths', header: 'PERIODICIDAD (MESES)', aliases: ['PERIODICIDAD', 'CADA (MESES)'], required: false, help: 'Opcional: cada cuántos meses le toca el preventivo (1 a 120).', width: 20 },
  { key: 'engineer', header: 'RESPONSABLE (CORREO)', aliases: ['RESPONSABLE', 'INGENIERO'], required: false, help: 'Opcional: correo del ingeniero biomédico que hará el mantenimiento.', width: 34 },
];
export const SCHEDULE_TEMPLATE_NAME = 'plantilla-programacion-mantenimiento.xlsx';

/** Accepts YYYY-MM-DD and DD/MM/YYYY. */
function parseSheetDate(s: string): Date | null {
  const m = /^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/.exec(s.trim());
  const iso = m ? `${m[3]}-${m[2]!.padStart(2, '0')}-${m[1]!.padStart(2, '0')}` : s.trim().slice(0, 10);
  try {
    return parseDate(iso, 'la fecha programada');
  } catch {
    return null;
  }
}

export interface ScheduleImportResult {
  read: number;
  valid: number;
  errors: { row: number; serial: string | null; reason: string }[];
  sample: { row: number; serial: string; scheduledOn: string; intervalMonths: number | null }[];
  applied?: number;
}

/** Simulates (or applies, all or nothing) an Excel of serial + scheduled date. */
export async function importSchedule(
  db: BiomedDb,
  access: BiomedAccess,
  rows: SheetRow<ScheduleColumn>[],
  apply: boolean,
  actor: InvActor,
  options: { reason?: unknown; mailer?: SgcMailer } = {}
): Promise<ScheduleImportResult> {
  assertCanAdmin(access);
  const engineers = new Set(await biomedEngineerEmails(db, access.idCompany));
  const errors: ScheduleImportResult['errors'] = [];
  const seen = new Map<string, number>();
  const parsed: { row: number; serial: string; scheduledOn: Date; intervalMonths: number | null; engineerEmail?: string }[] = [];
  for (const r of rows) {
    const serial = r.values.serial.trim();
    if (!serial) {
      errors.push({ row: r.row, serial: null, reason: 'Sin serie.' });
      continue;
    }
    const key = serial.toLowerCase();
    if (seen.has(key)) {
      errors.push({ row: r.row, serial, reason: `Serie repetida (también en la fila ${seen.get(key)}).` });
      continue;
    }
    seen.set(key, r.row);
    const scheduledOn = parseSheetDate(r.values.scheduledOn);
    if (!scheduledOn) {
      errors.push({ row: r.row, serial, reason: 'Fecha programada inválida.' });
      continue;
    }
    let intervalMonths: number | null = null;
    try {
      intervalMonths = parseInterval(r.values.intervalMonths);
    } catch (e) {
      errors.push({ row: r.row, serial, reason: (e as Error).message });
      continue;
    }
    const engineer = lower(r.values.engineer ?? '');
    if (engineer && !engineers.has(engineer)) {
      errors.push({ row: r.row, serial, reason: `${engineer} no es ingeniero biomédico de la empresa.` });
      continue;
    }
    parsed.push({ row: r.row, serial, scheduledOn, intervalMonths, ...(engineer ? { engineerEmail: engineer } : {}) });
  }
  const bySerial = new Map<string, number>();
  const serials = parsed.map((p) => p.serial);
  for (let i = 0; i < serials.length; i += 1000) {
    const found = await db.biomedEquipo.findMany({ where: { id_company: access.idCompany, serie: { in: serials.slice(i, i + 1000) } }, select: { id_biomed_equipo: true, serie: true } });
    for (const f of found) bySerial.set(f.serie.toLowerCase(), f.id_biomed_equipo);
  }
  const changes: ScheduleChange[] = [];
  for (const p of parsed) {
    const id = bySerial.get(p.serial.toLowerCase());
    if (!id) errors.push({ row: p.row, serial: p.serial, reason: 'La serie no está en el inventario.' });
    else changes.push({ equipmentId: id, serial: p.serial, scheduledOn: p.scheduledOn, intervalMonths: p.intervalMonths, engineerEmail: p.engineerEmail });
  }
  errors.sort((a, b) => a.row - b.row);
  const result: ScheduleImportResult = {
    read: rows.length,
    valid: changes.length,
    errors: errors.slice(0, 200),
    sample: changes.slice(0, 200).map((c) => ({ row: parsed.find((p) => p.serial === c.serial)!.row, serial: c.serial, scheduledOn: isoDate(c.scheduledOn)!, intervalMonths: c.intervalMonths })),
  };
  if (!apply) return result;
  if (errors.length) throw new SgcError(`El archivo tiene ${errors.length} fila(s) con error: corríjalas y vuelva a simular.`, 400);
  if (!changes.length) throw new SgcError('El archivo no tiene filas para programar.', 400);
  const w = await writeSchedule(db, access, changes, actor, 'excel', options.reason, options.mailer);
  return { ...result, applied: w.scheduled };
}

// ── Bulk life records (ZIP) ────────────────────────────────────────────────

/** A folder or file name safe for every operating system. */
export function safeName(s: string | null | undefined, fallback: string): string {
  const clean = (s ?? '')
    .normalize('NFC')
    .replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/^[.\s]+|[.\s]+$/g, '')
    .slice(0, 80);
  return clean || fallback;
}

/** Customer / delivery point / serial; equipment in stock go to «Bodega». */
export function lifeRecordZipPath(e: { serie: string; cliente: string | null; sede: string | null; estado: string }): string {
  const serial = safeName(e.serie, 'sin-serie');
  if (e.estado === 'bodega' || !e.cliente) return `Bodega/${serial}/hoja-de-vida-${serial}.pdf`;
  return `${safeName(e.cliente, 'Cliente')}/${safeName(e.sede, 'Sin punto de entrega')}/${serial}/hoja-de-vida-${serial}.pdf`;
}

/** The life record PDF of each selected equipment, in a ZIP organized by customer, delivery point and serial. */
export async function lifeRecordsZip(
  db: BiomedDb,
  access: BiomedAccess,
  rawIds: unknown,
  renderPdf: (html: string) => Promise<Uint8Array>,
  meta: { generatedBy: string; generatedAt: Date }
): Promise<{ zip: Uint8Array; files: number }> {
  assertCanUse(access);
  const ids = parseEquipmentIds(rawIds, MAX_ZIP_EQUIPMENT);
  const equipment = await equipmentOf(db, access, ids);
  const form = await findLifeRecordForm(db, access.idCompany);
  const zip = new JSZip();
  for (const e of equipment) {
    const record = await getLifeRecord(db, access, e.id_biomed_equipo);
    const pdf = await renderPdf(lifeRecordHtml(record, form, { companyName: access.companyName, generatedBy: meta.generatedBy, generatedAt: meta.generatedAt }));
    zip.file(lifeRecordZipPath(e), pdf);
  }
  return { zip: await zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' }), files: equipment.length };
}
