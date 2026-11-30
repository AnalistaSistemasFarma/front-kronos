/**
 * Dashboard TI - change control: links between a software / certificate /
 * domain record or a server / firewall asset and the SynerLink requests of the
 * «Control de cambios» workflow (table it_change_request_link). Pure helpers.
 */

export const CHANGE_TARGET_TYPES = ['software', 'asset'] as const;
export type ChangeTargetType = (typeof CHANGE_TARGET_TYPES)[number];

/** Workflows whose name contains this text are change control processes. */
export const CHANGE_PROCESS_PATTERN = 'control de cambio';

export const CHANGE_NOTE_LIMIT = 300;

export interface ChangeRequestLink {
  linkId: number;
  requestId: number;
  consecutive: string | null;
  subject: string | null;
  process: string | null;
  company: string | null;
  statusReq: number | null;
  createdAt: string | null;
  note: string;
  linkedAt: string | null;
  linkedBy: string | null;
}

export interface ChangeRequestCandidate {
  requestId: number;
  consecutive: string | null;
  subject: string | null;
  process: string | null;
  company: string | null;
  statusReq: number | null;
  createdAt: string | null;
}

/** Asset types that carry change control: servers and Fortinet / firewalls. */
export function isChangeControlAssetType(typeName: string | null | undefined): boolean {
  const key = (typeName ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
  return /servidor|server|fortinet|fortigate|firewall/.test(key);
}

export function isChangeTargetType(value: unknown): value is ChangeTargetType {
  return typeof value === 'string' && (CHANGE_TARGET_TYPES as readonly string[]).includes(value);
}

/** Request status groups used by the general requests list: 2 done, 3 cancelled, the rest pending. */
export function requestStatusInfo(statusReq: number | null | undefined): { label: string; color: string } {
  if (statusReq === 2) return { label: 'Completada', color: 'teal' };
  if (statusReq === 3) return { label: 'Cancelada', color: 'gray' };
  return { label: 'En curso', color: 'blue' };
}

/** Link to the request detail page. */
export const requestHref = (requestId: number) => `/process/request-general/view-request?id=${requestId}&from=general-requests`;

/** Link to create a change control request (company and process preselected when known). */
export function newRequestHref(companyId: number | null, processId: number | null): string {
  const params = new URLSearchParams();
  if (companyId) params.set('company', String(companyId));
  if (processId) params.set('linkedProcess', String(processId));
  const q = params.toString();
  return `/process/request-general/create-request${q ? `?${q}` : ''}`;
}

/** Cleans the search text: trims, collapses spaces, max 80 chars. */
export function cleanSearch(value: unknown): string {
  return String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, 80);
}
