/**
 * Catalog origin "nexo_view" (2026-12-14): a SAP view PUBLISHED by Nexo GSS (code catalog or
 * «Vistas y reportes»), read through Nexo GSS with the SynerLink token (scope views:read) instead
 * of going straight to the Service Layer. Nexo GSS reads the SQL mirror when it is on, so the
 * dashboards do not load SAP. SynerLink still decides who sees what (data_source_access); Nexo GSS
 * only receives the company of each read and the viewer e-mail for its audit log.
 *
 * Pure helpers (tested); the HTTP calls live in lib/nexo-gss/read.ts.
 */
export const NEXO_VIEWS_CONNECTION_KEY = 'nexo_views';
/** Same rule Nexo GSS applies to published views (CONTRATO.md §2.2). */
export const NEXO_VIEW_NAME_PATTERN = /^[A-Za-z_][A-Za-z0-9_]{0,90}B1SLQuery$/;
/** Nexo GSS answers 413 above this many rows instead of a partial list. */
export const NEXO_MAX_ROWS = 50_000;
const COLUMN_PATTERN = /^[\p{L}_][\p{L}\p{N}_]{0,127}$/u;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * SynerLink company (dbo.company.company) → Nexo GSS company key (internal/companies of Nexo GSS).
 * Accents, spaces and symbols are ignored. A company without a key (e.g. ONELATAMONCO) is not read.
 */
const NEXO_COMPANY_ALIASES: Record<string, string> = {
  FARMALOGICA: 'FARMALOGICA',
  ONELATAM: 'ONELATAM',
  ONELATAMPHARMA: 'ONELATAM',
  GSS: 'GSS',
  GROUPSHAREDSERVICES: 'GSS',
  ABAMIA: 'ABAMIA',
  MEDITRACK: 'MEDITRACK',
  KELAB: 'KELAB',
  KELABANALITICA: 'KELAB',
  BIOSELECT: 'BIOSELECT',
  RYAN: 'RYAN',
};

export function nexoCompanyKey(companyName: string): string | null {
  const compact = companyName
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '');
  return NEXO_COMPANY_ALIASES[compact] ?? null;
}

/**
 * Query string of a view read: only the needed columns and a validated date window (identifiers
 * and dates checked again, never user text). The SynerLink extra columns (CompanyId/CompanyName)
 * are added after the read, so they are never asked for.
 */
export function nexoViewQuery(columns: readonly string[], dateColumn: string | null, window: { from: string; to: string } | null, extra: readonly string[] = []): string {
  const skip = new Set(extra.map((c) => c.toLowerCase()));
  const cols = [...new Set(columns)].filter((c) => !skip.has(c.toLowerCase()));
  for (const c of cols) if (!COLUMN_PATTERN.test(c)) throw new Error('invalid column');
  const params = new URLSearchParams();
  if (cols.length) params.set('$select', cols.join(','));
  if (dateColumn && window) {
    if (!COLUMN_PATTERN.test(dateColumn) || !DATE.test(window.from) || !DATE.test(window.to)) throw new Error('invalid window');
    params.set('$filter', `${dateColumn} ge '${window.from}' and ${dateColumn} le '${window.to}'`);
  }
  return params.toString();
}
