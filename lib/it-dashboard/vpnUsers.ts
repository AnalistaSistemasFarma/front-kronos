/**
 * Dashboard TI - «Usuarios VPN» of Software (2026-12-23, Cristian Baldion): user, company and
 * whether it is enabled, typed by hand or read from an Excel file. Passwords are never stored.
 * Pure helpers.
 */

export const VPN_USERNAME_MAX = 200;
export const MAX_VPN_IMPORT = 5000;
export const VPN_HEADERS = ['Usuario', 'Empresa', 'Estado'] as const;
export const vpnStateLabel = (enabled: boolean) => (enabled ? 'Habilitado' : 'Deshabilitado');

export interface VpnUserInput {
  username: string;
  companyId: number;
  enabled: boolean;
}

export interface VpnUser extends VpnUserInput {
  id: number;
  company: string;
}

type Company = { id: number; name: string };

const clean = (v: unknown) => (v == null ? '' : String(v).replace(/\s+/g, ' ').trim());

/** Lower case, without accents. */
const norm = (v: unknown) =>
  clean(v)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();

/** Same company and user name (ignoring case and accents) is the same record. */
export const vpnKey = (v: { username: string; companyId: number }) => `${v.companyId}|${norm(v.username)}`;

export function validateVpnUser(body: unknown): { ok: true; value: VpnUserInput } | { ok: false; error: string } {
  const src = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
  const username = clean(src.username);
  if (!username) return { ok: false, error: 'Escriba el usuario.' };
  if (username.length > VPN_USERNAME_MAX) return { ok: false, error: `El usuario admite máximo ${VPN_USERNAME_MAX} caracteres.` };
  const companyId = Number(src.companyId);
  if (!Number.isSafeInteger(companyId) || companyId <= 0) return { ok: false, error: 'Elija la empresa.' };
  if (typeof src.enabled !== 'boolean') return { ok: false, error: 'Elija el estado.' };
  return { ok: true, value: { username, companyId, enabled: src.enabled } };
}

/** Validated rows of an import, without repeats (the last one wins), or the first error. */
export function validateVpnImport(rows: unknown): { ok: true; value: VpnUserInput[] } | { ok: false; error: string } {
  if (!Array.isArray(rows) || !rows.length) return { ok: false, error: 'El archivo no tiene usuarios para importar.' };
  if (rows.length > MAX_VPN_IMPORT) return { ok: false, error: `Máximo ${MAX_VPN_IMPORT} usuarios por archivo.` };
  const byKey = new Map<string, VpnUserInput>();
  for (const [i, row] of rows.entries()) {
    const v = validateVpnUser(row);
    if (!v.ok) return { ok: false, error: `Registro ${i + 1}: ${v.error}` };
    byKey.set(vpnKey(v.value), v.value);
  }
  return { ok: true, value: [...byKey.values()] };
}

/** «Habilitado» / «Deshabilitado» and usual equivalents. Null when not recognized. */
export function parseVpnState(value: unknown): boolean | null {
  const s = norm(value);
  if (['habilitado', 'habilitada', 'activo', 'activa', 'enabled', 'si', 'true', '1'].includes(s)) return true;
  if (['deshabilitado', 'deshabilitada', 'inhabilitado', 'inactivo', 'inactiva', 'disabled', 'no', 'false', '0'].includes(s)) return false;
  return null;
}

const companyKey = (v: unknown) =>
  norm(v)
    // eslint-disable-next-line security/detect-unsafe-regex -- only single optional characters, no unbounded quantifier
    .replace(/\bs\.?\s?a\.?(\s?s\.?)?$/, '')
    .replace(/[^a-z0-9]/g, '');

/** Company written in the file: same name ignoring case, spaces and «S.A.», or the only one that contains it. */
export function matchCompany(value: unknown, companies: Company[]): Company | null {
  const key = companyKey(value);
  if (!key) return null;
  const exact = companies.find((c) => companyKey(c.name) === key);
  if (exact) return exact;
  if (key.length < 4) return null;
  const partial = companies.filter((c) => companyKey(c.name).includes(key));
  return partial.length === 1 ? partial[0] : null;
}

export interface VpnSheet {
  valid: VpnUserInput[];
  errors: Array<{ row: number; error: string }>;
}

/**
 * Reads the cells of the first sheet. The first row has the headers, in any order. An empty
 * company takes the default one (the company chosen in the dashboard), when there is one.
 */
export function readVpnSheet(cells: string[][], companies: Company[], defaultCompanyId: number | null): VpnSheet | { error: string } {
  const headers = (cells[0] ?? []).map(norm);
  const [userCol, companyCol, stateCol] = VPN_HEADERS.map((h) => headers.indexOf(norm(h)));
  if (userCol < 0 || stateCol < 0 || (companyCol < 0 && defaultCompanyId == null)) {
    return { error: `La primera fila debe tener las columnas ${VPN_HEADERS.join(', ')}. Puede usar la plantilla.` };
  }
  const valid: VpnUserInput[] = [];
  const errors: VpnSheet['errors'] = [];
  cells.slice(1).forEach((line, i) => {
    if (!line.some((c) => clean(c))) return;
    const row = i + 2;
    const companyText = companyCol < 0 ? '' : clean(line[companyCol]);
    const companyId = companyText ? matchCompany(companyText, companies)?.id : defaultCompanyId;
    const enabled = parseVpnState(line[stateCol]);
    if (companyId == null) {
      errors.push({ row, error: companyText ? `Empresa no reconocida: ${companyText}` : 'Falta la empresa' });
    } else if (enabled == null) {
      errors.push({ row, error: 'El estado debe ser Habilitado o Deshabilitado' });
    } else {
      const v = validateVpnUser({ username: line[userCol], companyId, enabled });
      if (v.ok) valid.push(v.value);
      else errors.push({ row, error: v.error });
    }
  });
  return { valid, errors };
}
