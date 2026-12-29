import { brandName } from '../brand/config';

export const INVOICE_TRACE_MAX = 254;

const BOGOTA_OFFSET_MS = -5 * 60 * 60 * 1000;

const two = (n: number) => String(n).padStart(2, '0');

export function approvalTrace(person: string, comment: string, at: Date = new Date()): string {
  const local = new Date(at.getTime() + BOGOTA_OFFSET_MS);
  const date = `${local.getUTCFullYear()}-${two(local.getUTCMonth() + 1)}-${two(local.getUTCDate())}`;
  const hours = local.getUTCHours();
  const hour12 = hours % 12 === 0 ? 12 : hours % 12;
  const time = `${hour12}:${two(local.getUTCMinutes())}:${two(local.getUTCSeconds())} ${hours < 12 ? 'a.m.' : 'p.m.'}`;
  const name = person.replace(/[:\s]+/g, ' ').trim() || brandName();
  const note = comment.replace(/\s+/g, ' ').trim() || 'Autorizado';
  return `${date} ${time} ${name}: ${note}`.slice(0, INVOICE_TRACE_MAX);
}

/** Who did not authorize, when and why, in the format of the approvals. */
export function rejectionTrace(person: string, reason: string, at: Date = new Date()): string {
  return approvalTrace(person, rejectionReason(reason), at);
}

export function rejectionReason(reason: string): string {
  return reason.replace(/\s+/g, ' ').trim().slice(0, INVOICE_TRACE_MAX);
}
