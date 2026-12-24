import type { Access, Grantable } from './engine';

/** Resources that an administrator opens for an agent. The runtime checks its own ceiling again before every call. */

export interface DirectoryItem {
  id: number;
  kind: string;
  company: string;
  code: string;
  label: string;
  sensitive: boolean;
}

export interface ResourceGrant {
  id: number;
  kind: string;
  company: string;
  code: string;
  label: string;
  sensitive: boolean;
  folder: string;
  access: Access;
  reason: string;
  endsAt: string | null;
  createdBy: string;
}

export interface GrantState {
  directory: DirectoryItem[];
  grants: ResourceGrant[];
}

export interface GrantInput {
  resource: DirectoryItem;
  folder: string;
  access: Access;
  reason: string;
  endsAt: string | null;
}

export const SENSITIVE_REASON_MIN = 15;
// Same rule as the runtime: a plain relative path that cannot climb or hide.
const BAD = /["*:<>?\\|%\u0000-\u001f\u007f]/;

/** Returns the clean folder, "" for the whole site, or null when it is not a plain path. */
export function cleanFolder(value: unknown): string | null {
  if (value === undefined || value === null) return '';
  if (typeof value !== 'string') return null;
  const text = value.normalize('NFC').trim().replace(/^\/+|\/+$/g, '');
  if (!text) return '';
  if (text.length > 400) return null;
  const bad = text.split('/').some((p) => !p || p === '.' || p === '..' || p !== p.trim() || p.endsWith('.') || BAD.test(p));
  return bad ? null : text;
}

export function validateGrant(grantable: Grantable[] | undefined, directory: DirectoryItem[], body: Record<string, unknown>, now = new Date()): { value: GrantInput } | { error: string } {
  const resource = directory.find((d) => d.id === body.resource);
  if (!resource) return { error: 'Escoja un recurso de la lista.' };
  const limit = grantable?.find((g) => g.kind === resource.kind);
  if (!limit || !limit.companies[resource.company]) return { error: 'La política base de este agente no permite ese tipo de recurso en esa empresa. Eso se cambia en el código, con revisión.' };
  if ((body.access !== 'read' && body.access !== 'write') || !limit.access.includes(body.access)) return { error: 'La política base de este agente solo permite leer ese recurso.' };
  const folder = cleanFolder(body.folder);
  if (folder === null) return { error: 'La carpeta no es válida. Escríbala como en SharePoint, por ejemplo Informes/2026.' };
  if (folder && !limit.folders[resource.company]) return { error: 'El conector de esa empresa no permite limitar a una carpeta.' };
  const reason = typeof body.reason === 'string' ? body.reason.replace(/\s+/g, ' ').trim().slice(0, 300) : '';
  if (!reason) return { error: 'Escriba el motivo.' };
  if (resource.sensitive && reason.length < SENSITIVE_REASON_MIN) return { error: `Este sitio puede tener datos personales protegidos. Explique el motivo en al menos ${SENSITIVE_REASON_MIN} caracteres.` };
  if (body.endsAt === null || body.endsAt === undefined || body.endsAt === '') return { value: { resource, folder, access: body.access, reason, endsAt: null } };
  const ends = new Date(String(body.endsAt));
  if (!(ends.getTime() > now.getTime())) return { error: 'La fecha final debe ser posterior a hoy.' };
  return { value: { resource, folder, access: body.access, reason, endsAt: ends.toISOString() } };
}
