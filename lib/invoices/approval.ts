import { brandName } from '../brand/config';

/** Size of the SAP fields that hold date, time, person and comment together. */
export const INVOICE_TRACE_MAX = 254;
/** What a person can write: with the date and the name it always fits. */
export const INVOICE_COMMENT_MAX = 200;

const BOGOTA_OFFSET_MS = -5 * 60 * 60 * 1000;

const two = (n: number) => String(n).padStart(2, '0');

const singleLine = (value: string) => value.replace(/\s+/g, ' ').trim();

export function approvalTrace(person: string, comment: string, at: Date = new Date()): string {
  const local = new Date(at.getTime() + BOGOTA_OFFSET_MS);
  const date = `${local.getUTCFullYear()}-${two(local.getUTCMonth() + 1)}-${two(local.getUTCDate())}`;
  const hours = local.getUTCHours();
  const hour12 = hours % 12 === 0 ? 12 : hours % 12;
  const time = `${hour12}:${two(local.getUTCMinutes())}:${two(local.getUTCSeconds())} ${hours < 12 ? 'a.m.' : 'p.m.'}`;
  const note = singleLine(comment) || 'Autorizado';
  // A long name is cut before the comment is.
  const room = INVOICE_TRACE_MAX - `${date} ${time} : `.length - Math.min(note.length, INVOICE_COMMENT_MAX);
  const name = (person.replace(/[:\s]+/g, ' ').trim() || brandName()).slice(0, room).trim();
  return `${date} ${time} ${name}: ${note}`.slice(0, INVOICE_TRACE_MAX);
}

/** Who did not authorize, when and why, in the format of the approvals. */
export function rejectionTrace(person: string, reason: string, at: Date = new Date()): string {
  return approvalTrace(person, rejectionReason(reason), at);
}

/** Error when SAP would not keep the whole comment. */
export function commentError(comment: string): string | null {
  return singleLine(comment).length > INVOICE_COMMENT_MAX ? `El comentario admite máximo ${INVOICE_COMMENT_MAX} caracteres.` : null;
}

export function rejectionReason(reason: string): string {
  return singleLine(reason).slice(0, INVOICE_COMMENT_MAX);
}
