/**
 * Value maps of the catalog (pure): a configurable translation of SAP values into business
 * categories, edited by an administrator in "Catálogo de datos" (no code, no PR).
 *
 * First map: cost_factor ("Factor de costo", Nicolás Rivera 2026-12-10, purchasing template):
 * the item group of a document line -> Materia prima, Material de empaque, Mantenimiento,
 * Servicios, Administrativo. Item groups are per company (their names differ), so a row may
 * name one company or apply to all. Lines bought with a generic service item (e.g. SERV0000,
 * most purchase order lines of Farmalógica) carry no useful group: for them a row can map a
 * GL account PREFIX of the line (AccountCode) instead.
 *
 * Resolution of one line: an account-prefix row (longest prefix; the company's rows before the
 * rows for all companies) wins over the item group row; without any match: "Sin clasificar".
 */
export const VALUE_MAP_KINDS = ['item_group', 'account_prefix'] as const;
export type ValueMapKind = (typeof VALUE_MAP_KINDS)[number];

export interface ValueMapDefinition {
  key: string;
  label: string;
  /** Value when no row matches. */
  fallback: string;
  /** Suggested targets in the admin screen (free text is also accepted). */
  targets: readonly string[];
}

export const VALUE_MAPS: ReadonlyMap<string, ValueMapDefinition> = new Map([
  [
    'cost_factor',
    {
      key: 'cost_factor',
      label: 'Factor de costo',
      fallback: 'Sin clasificar',
      targets: ['Materia prima', 'Material de empaque', 'Mantenimiento', 'Servicios', 'Administrativo'],
    },
  ],
]);

/** One row of data_catalog_value_map. */
export interface ValueMapRow {
  id: number;
  mapKey: string;
  /** null = every company. */
  companyId: number | null;
  kind: ValueMapKind;
  /** Item group name, or the GL account prefix. */
  sourceValue: string;
  targetValue: string;
}

export const VALUE_MAP_LIMITS = { sourceChars: 200, targetChars: 100, rowsPerMap: 2000 } as const;

const norm = (s: string) => s.trim().toLocaleUpperCase('es');

/** Resolver of one map, built once per load (pure). */
export function valueMapResolver(rows: readonly ValueMapRow[], fallback: string): (companyId: number, itemGroup: string | null, account: string | null) => string {
  const groups = new Map<string, string>();
  const accounts: Array<{ companyId: number | null; prefix: string; target: string }> = [];
  for (const r of rows) {
    if (r.kind === 'item_group') groups.set(`${r.companyId ?? '*'}|${norm(r.sourceValue)}`, r.targetValue);
    else accounts.push({ companyId: r.companyId, prefix: r.sourceValue.trim(), target: r.targetValue });
  }
  // Longest prefix first; at the same length the company row before the "all companies" row.
  accounts.sort((a, b) => b.prefix.length - a.prefix.length || (a.companyId === null ? 1 : 0) - (b.companyId === null ? 1 : 0));
  return (companyId, itemGroup, account) => {
    if (account) {
      for (const a of accounts) if ((a.companyId === null || a.companyId === companyId) && a.prefix && account.startsWith(a.prefix)) return a.target;
    }
    if (itemGroup) {
      const g = norm(itemGroup);
      return groups.get(`${companyId}|${g}`) ?? groups.get(`*|${g}`) ?? fallback;
    }
    return fallback;
  };
}

export type ValueMapInputError = string;

/** Validates an admin row (returns an error text or null). */
export function checkValueMapRow(r: Omit<ValueMapRow, 'id'>): ValueMapInputError | null {
  if (!VALUE_MAPS.has(r.mapKey)) return 'mapa desconocido';
  if (!(VALUE_MAP_KINDS as readonly string[]).includes(r.kind)) return 'tipo de valor inválido';
  if (r.companyId !== null && (!Number.isInteger(r.companyId) || r.companyId <= 0)) return 'empresa inválida';
  const source = r.sourceValue.trim();
  if (!source || source.length > VALUE_MAP_LIMITS.sourceChars) return 'valor de SAP vacío o demasiado largo';
  if (r.kind === 'account_prefix' && !/^[0-9A-Za-z_.-]{1,40}$/.test(source)) return 'el prefijo de cuenta solo admite letras, números, punto, guion y guion bajo';
  const target = r.targetValue.trim();
  if (!target || target.length > VALUE_MAP_LIMITS.targetChars) return 'categoría vacía o demasiado larga';
  return null;
}
