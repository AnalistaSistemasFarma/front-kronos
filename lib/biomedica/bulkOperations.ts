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
  insertMaintenance,
  lifeRecordHtml,
  parseDate,
  parseMaintenanceFields,
} from './lifeRecord';
import type { SheetColumn, SheetRow } from './sheetImport';

/**
 * BIOMEDICAL ENGINEERING · BULK OPERATIONS (2026-11-30; Calidad OLP meeting): with 6,128 pumps nothing can be done one
 * by one.
 *  - Bulk maintenance: several equipment attended in the same visit get the same maintenance in one step.
 *  - Bulk scheduling: a maintenance date for many equipment at once, by selection or by an Excel file (serial + date).
 *  - Bulk life records: the life record PDF of each selected equipment in a ZIP, by customer / delivery point / serial,
 *    ready to send with a delivery.
 * The responsible of a maintenance is always the person in the session (no list to keep up to date).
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
}

async function writeSchedule(db: BiomedDb, access: BiomedAccess, changes: ScheduleChange[], actor: InvActor, source: string) {
  const email = lower(actor.email);
  const now = new Date();
  const batch = randomUUID().slice(0, 18);
  await db.$transaction(
    async (tx) => {
      for (const c of changes) {
        await tx.biomedEquipo.update({
          where: { id_biomed_equipo: c.equipmentId },
          data: { scheduled_maintenance_date: c.scheduledOn, ...(c.intervalMonths ? { maintenance_interval_months: c.intervalMonths } : {}), updated_by: email, updated_at: now },
        });
        await tx.biomedEquipoEvento.create({
          data: {
            id_company: access.idCompany,
            id_biomed_equipo: c.equipmentId,
            accion: LIFE_RECORD_ACTIONS.maintenanceScheduled,
            despues: JSON.stringify({ scheduledOn: isoDate(c.scheduledOn), ...(c.intervalMonths ? { intervalMonths: c.intervalMonths } : {}), source, batch }),
            actor_email: email,
            ip: actor.ip ?? null,
          },
        });
      }
    },
    { timeout: 120_000, maxWait: 10_000 }
  );
  return { scheduled: changes.length, batch };
}

/** «Programar mantenimiento» for the selected equipment: one date (and optionally the interval) for all of them. */
export async function scheduleMaintenance(db: BiomedDb, access: BiomedAccess, input: Record<string, unknown>, actor: InvActor) {
  assertCanUse(access);
  const ids = parseEquipmentIds(input.equipmentIds, MAX_BULK_EQUIPMENT);
  const scheduledOn = parseDate(input.scheduledOn, 'la fecha programada')!;
  const intervalMonths = parseInterval(input.intervalMonths);
  const equipment = await equipmentOf(db, access, ids);
  return writeSchedule(db, access, equipment.map((e) => ({ equipmentId: e.id_biomed_equipo, serial: e.serie, scheduledOn, intervalMonths })), actor, 'selection');
}

export type ScheduleColumn = 'serial' | 'scheduledOn' | 'intervalMonths';
export const SCHEDULE_COLUMNS: SheetColumn<ScheduleColumn>[] = [
  { key: 'serial', header: 'SERIE', aliases: ['SERIAL', 'NO SERIE'], required: true, help: 'Serie del equipo, tal como está en el inventario.', width: 22 },
  { key: 'scheduledOn', header: 'FECHA PROGRAMADA', aliases: ['FECHA', 'FECHA MANTENIMIENTO'], required: true, help: 'Fecha del mantenimiento, en formato fecha de Excel o AAAA-MM-DD.', width: 18 },
  { key: 'intervalMonths', header: 'PERIODICIDAD (MESES)', aliases: ['PERIODICIDAD', 'CADA (MESES)'], required: false, help: 'Opcional: cada cuántos meses le toca el preventivo (1 a 120).', width: 20 },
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
export async function importSchedule(db: BiomedDb, access: BiomedAccess, rows: SheetRow<ScheduleColumn>[], apply: boolean, actor: InvActor): Promise<ScheduleImportResult> {
  assertCanUse(access);
  const errors: ScheduleImportResult['errors'] = [];
  const seen = new Map<string, number>();
  const parsed: { row: number; serial: string; scheduledOn: Date; intervalMonths: number | null }[] = [];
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
    parsed.push({ row: r.row, serial, scheduledOn, intervalMonths });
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
    else changes.push({ equipmentId: id, serial: p.serial, scheduledOn: p.scheduledOn, intervalMonths: p.intervalMonths });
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
  const w = await writeSchedule(db, access, changes, actor, 'excel');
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
