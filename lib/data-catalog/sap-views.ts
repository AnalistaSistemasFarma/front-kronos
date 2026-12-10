/**
 * Catalog origin "sap_view": the SAP views ALREADY exposed to the Service Layer query service
 * (SQLViews, read as GET view.svc/<Name>), one company after another, GET only. SynerLink never
 * creates nor registers a view: an administrator picks one that exists and declares its
 * dimensions and measures in the catalog admin screen (no code, no PR).
 *
 * Verified in PRUEBAS 2026-12-10: every company lists its views in SQLViews (Farmalógica 13,
 * Ryan 9, OLP 15, Meditrack 7, Abamia 10, GSS 6, Kelab 4) and describes their columns in
 * view.svc/$metadata (<EntityType Name="..."><Property Name="..." Type="Edm.*"/>). The same
 * view name may exist in several companies; the rows carry CompanyId / CompanyName.
 */
export const SAP_VIEWS_CONNECTION_KEY = 'sap_sl_views';
export const SAP_VIEW_NAME_PATTERN = /^[A-Za-z_][A-Za-z0-9_]{0,127}$/;
/** Columns SynerLink adds to every row (the company the row was read from). */
export const SAP_VIEW_EXTRA_COLUMNS = [
  { name: 'CompanyId', typeName: 'int' },
  { name: 'CompanyName', typeName: 'nvarchar' },
] as const;
/** Internal key of view.svc rows, never offered. */
const INTERNAL = new Set(['id__']);

export interface SapViewColumn {
  name: string;
  typeName: 'nvarchar' | 'int' | 'decimal' | 'date' | 'bit';
}

function typeOf(edm: string): SapViewColumn['typeName'] {
  if (/^Edm\.(Int16|Int32|Int64|Byte|SByte)$/.test(edm)) return 'int';
  if (/^Edm\.(Double|Decimal|Single)$/.test(edm)) return 'decimal';
  if (/^Edm\.(Date|DateTime|DateTimeOffset)$/.test(edm)) return 'date';
  if (edm === 'Edm.Boolean') return 'bit';
  return 'nvarchar';
}

/** view.svc/$metadata -> view name -> columns (names a catalog field may use; others are skipped). */
export function parseViewMetadata(xml: string): Map<string, SapViewColumn[]> {
  const out = new Map<string, SapViewColumn[]>();
  for (const m of xml.matchAll(/<EntityType\s+Name="([^"]+)"[^>]*>([\s\S]*?)<\/EntityType>/g)) {
    const columns: SapViewColumn[] = [];
    for (const p of m[2].matchAll(/<Property\s+([^>]*?)\/?>/g)) {
      const name = /\bName="([^"]+)"/.exec(p[1])?.[1];
      const type = /\bType="([^"]+)"/.exec(p[1])?.[1] ?? 'Edm.String';
      if (!name || INTERNAL.has(name) || !SAP_VIEW_NAME_PATTERN.test(name)) continue;
      columns.push({ name, typeName: typeOf(type) });
    }
    out.set(m[1], columns);
  }
  return out;
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** GET path of a view for the columns a block needs and a validated window (identifiers checked again). */
export function sapViewPath(view: string, columns: readonly string[], dateColumn: string | null, window: { from: string; to: string } | null): string {
  if (!SAP_VIEW_NAME_PATTERN.test(view)) throw new Error('invalid view');
  const extra = new Set<string>(SAP_VIEW_EXTRA_COLUMNS.map((c) => c.name.toLowerCase()));
  const cols = [...new Set(columns)].filter((c) => !extra.has(c.toLowerCase()));
  for (const c of cols) if (!SAP_VIEW_NAME_PATTERN.test(c)) throw new Error('invalid column');
  const parts: string[] = [];
  if (cols.length) parts.push(`$select=${cols.join(',')}`);
  if (dateColumn && window) {
    if (!SAP_VIEW_NAME_PATTERN.test(dateColumn) || !DATE.test(window.from) || !DATE.test(window.to)) throw new Error('invalid window');
    parts.push(`$filter=${dateColumn} ge '${window.from}' and ${dateColumn} le '${window.to}'`);
  }
  return `view.svc/${view}${parts.length ? `?${parts.join('&')}` : ''}`;
}
