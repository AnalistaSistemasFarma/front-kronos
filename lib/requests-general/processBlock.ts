/**
 * Temporary block of a flow (process_category): rules without a database, shared by the server and the screens.
 *
 * While a block is live nobody can create a request in that process. The block ends by itself: every reader compares
 * its dates with the current time, there is no job. Requests that already exist are never touched.
 *
 * Dates: people type Bogotá wall-clock time (UTC-5 all year, no daylight saving); the table stores UTC.
 */

export const PROCESS_BLOCK_REASON_MAX = 300;
export const PROCESS_BLOCK_MAX_PROCESSES = 100;
export const PROCESS_BLOCKED_CODE = 'PROCESS_BLOCKED';
export const PROCESS_BLOCKED_STATUS = 409;

const BOGOTA_OFFSET_MS = 5 * 60 * 60 * 1000;
const MONTHS = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
const pad = (n: number) => String(n).padStart(2, '0');

/** What a person who wants to create a request sees. `endsAt` is ISO UTC. */
export interface ProcessBlockView {
  reason: string;
  endsAt: string;
  message: string;
}

/** "YYYY-MM-DDTHH:mm" in Bogotá time → the instant, or null when it is not a real date. */
export function parseBogotaDateTime(value: unknown): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(String(value ?? '').trim());
  if (!m) return null;
  const [year, month, day, hour, minute] = m.slice(1).map(Number);
  const wall = new Date(Date.UTC(year, month - 1, day, hour, minute));
  // Date.UTC rolls over impossible dates (February 30, 25:00): reject them.
  if (wall.toISOString().slice(0, 16) !== `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}`) return null;
  return new Date(wall.getTime() + BOGOTA_OFFSET_MS);
}

/** Instant → value of an <input type="datetime-local"> in Bogotá time, whatever the time zone of the device. */
export function toBogotaInput(value: Date | string): string {
  return new Date(new Date(value).getTime() - BOGOTA_OFFSET_MS).toISOString().slice(0, 16);
}

/** "24 de diciembre de 2026 a las 5:00 p. m." in Bogotá time; at midnight only the date. */
export function formatBlockDate(value: Date | string): string {
  const d = new Date(new Date(value).getTime() - BOGOTA_OFFSET_MS);
  const hour = d.getUTCHours();
  const date = `${d.getUTCDate()} de ${MONTHS[d.getUTCMonth()]} de ${d.getUTCFullYear()}`;
  if (hour === 0 && d.getUTCMinutes() === 0) return date;
  return `${date} a las ${hour % 12 || 12}:${pad(d.getUTCMinutes())} ${hour < 12 ? 'a. m.' : 'p. m.'}`;
}

/** The single sentence every channel shows (screen, API, assistants, public form). */
export function processBlockMessage(reason: string, endsAt: Date | string): string {
  const text = reason.trim();
  return `Este módulo está bloqueado por: ${text}${/[.!?…]$/.test(text) ? '' : '.'} Estará disponible el ${formatBlockDate(endsAt).replace(/\.$/, '')}.`;
}

/** Advance notice of a scheduled block, for people who open the process before it starts. */
export function upcomingBlockMessage(reason: string, startsAt: Date | string, endsAt: Date | string): string {
  const until = formatBlockDate(endsAt).replace(/\.$/, '');
  const text = reason.trim();
  return `A partir del ${formatBlockDate(startsAt)} este módulo no estará disponible, hasta el ${until}. Motivo: ${text}${/[.!?…]$/.test(text) ? '' : '.'}`;
}

export function toBlockView(reason: string, endsAt: Date | string): ProcessBlockView {
  return { reason, endsAt: new Date(endsAt).toISOString(), message: processBlockMessage(reason, endsAt) };
}

export function isBlockLive(block: { startsAt?: Date | string | null; endsAt: Date | string }, now: Date = new Date()): boolean {
  const starts = block.startsAt ? new Date(block.startsAt).getTime() : 0;
  return starts <= now.getTime() && now.getTime() < new Date(block.endsAt).getTime();
}

export interface ProcessBlockInput {
  processIds: number[];
  reason: string;
  /** null = from now. */
  startsAt: Date | null;
  endsAt: Date;
}

export function parseProcessIds(value: unknown): number[] | null {
  if (!Array.isArray(value)) return null;
  const ids = [...new Set(value.map(Number))];
  return ids.length && ids.length <= PROCESS_BLOCK_MAX_PROCESSES && ids.every((n) => Number.isInteger(n) && n > 0) ? ids.sort((a, b) => a - b) : null;
}

/** Validates the administrator's form. The reason is plain text: control characters and line breaks become spaces. */
export function validateBlockInput(body: Record<string, unknown> | null, now: Date = new Date()): { value: ProcessBlockInput } | { error: string } {
  const processIds = parseProcessIds(body?.processIds);
  if (!processIds) return { error: `Elija entre 1 y ${PROCESS_BLOCK_MAX_PROCESSES} procesos.` };
  const reason = String(body?.reason ?? '').replace(/\p{Cc}+/gu, ' ').replace(/\s+/g, ' ').trim();
  if (!reason) return { error: 'Escriba el motivo del bloqueo.' };
  if (reason.length > PROCESS_BLOCK_REASON_MAX) return { error: `El motivo admite máximo ${PROCESS_BLOCK_REASON_MAX} caracteres.` };
  const endsAt = parseBogotaDateTime(body?.endsAt);
  if (!endsAt) return { error: 'Indique la fecha y la hora en que termina el bloqueo.' };
  if (endsAt.getTime() <= now.getTime()) return { error: 'La fecha de fin debe ser posterior a este momento.' };
  let startsAt: Date | null = null;
  if (body?.startsAt) {
    startsAt = parseBogotaDateTime(body.startsAt);
    if (!startsAt) return { error: 'La fecha de inicio no es válida.' };
    if (startsAt.getTime() >= endsAt.getTime()) return { error: 'La fecha de fin debe ser posterior a la de inicio.' };
    if (startsAt.getTime() <= now.getTime()) startsAt = null;
  }
  return { value: { processIds, reason, startsAt, endsAt } };
}

/** Thrown by every creation path when the process is blocked. Its message is safe to show to the person. */
export class ProcessBlockedError extends Error {
  readonly code = PROCESS_BLOCKED_CODE;
  readonly status = PROCESS_BLOCKED_STATUS;
  constructor(readonly block: ProcessBlockView) {
    super(block.message);
    this.name = 'ProcessBlockedError';
  }
}

/** By code and not by instanceof: each server bundle can carry its own copy of the class. */
export function isProcessBlockedError(error: unknown): error is ProcessBlockedError {
  return typeof error === 'object' && error !== null && (error as { code?: unknown }).code === PROCESS_BLOCKED_CODE;
}

/** JSON body of the refusal: `error` is what the existing screens already show. */
export function processBlockedBody(error: ProcessBlockedError) {
  return { error: error.block.message, code: PROCESS_BLOCKED_CODE, block: error.block };
}
