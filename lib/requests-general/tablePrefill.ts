/**
 * TABLE PREFILL (2026-12-28): a table field can take its rows from another table of the same request,
 * so each area receives the order's products instead of typing them again. PURE module.
 *
 * Configured in the target table's config_json, next to its columns:
 *
 *   "prefill": {
 *     "from": "Productos de la orden de compra",          // label of the source table field
 *     "copy": ["articulo"],                                 // columns copied as they are (same key)
 *     "expand": { "column": "material",                     // optional: one row per value
 *                 "values": ["Etiqueta", "Inserto", "Plegadiza"] },
 *     "where": { "column": "falta_material", "equals": true } // optional: only these source rows
 *   }
 *
 * Rules:
 * - Rows are only ADDED: a row the area already has (same copied/expanded values) is never touched,
 *   and nothing is deleted when the source changes. What an area wrote is never overwritten.
 * - Targets can be chained (Compras takes the rows Planeación marked), so prefill runs until stable.
 */

import { parseTableValue, type TableRow } from './tableField';

export type TablePrefill = {
  from: string;
  copy: string[];
  expand?: { column: string; values: string[] };
  where?: { column: string; equals: unknown };
};

/** Field metadata needed to prefill (any field of the process; only tables take part). */
export type PrefillField = { id: number; field_label: string; field_type: string; config_json?: string | null };

const MAX_ROWS = 500;

function str(v: unknown): string {
  return typeof v === 'string' ? v.trim() : '';
}

/** The «prefill» block of a table config, or null when absent or invalid. Never throws. */
export function parsePrefill(configJson: string | null | undefined): TablePrefill | null {
  if (!configJson || typeof configJson !== 'string') return null;
  let raw: unknown;
  try {
    raw = JSON.parse(configJson);
  } catch {
    return null;
  }
  const p = (raw as { prefill?: unknown })?.prefill as Record<string, unknown> | undefined;
  if (!p || typeof p !== 'object') return null;
  const from = str(p.from);
  const copy = Array.isArray(p.copy) ? p.copy.map(str).filter(Boolean) : [];
  if (!from || copy.length === 0) return null;
  const out: TablePrefill = { from, copy };
  const e = p.expand as Record<string, unknown> | undefined;
  if (e && typeof e === 'object') {
    const column = str(e.column);
    const values = Array.isArray(e.values) ? e.values.map(str).filter(Boolean) : [];
    if (column && values.length) out.expand = { column, values };
  }
  const w = p.where as Record<string, unknown> | undefined;
  if (w && typeof w === 'object' && str(w.column)) out.where = { column: str(w.column), equals: w.equals };
  return out;
}

/**
 * Comparable form of a cell: «PTAM0157 - AMPICILINA…» and «ptam0157» are the same item; text is
 * compared without case or extra spaces.
 */
export function cellKey(value: unknown): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'boolean') return value ? '1' : '0';
  if (typeof value === 'object') {
    const o = value as Record<string, unknown>;
    return cellKey(o.ItemCode ?? o.CardCode ?? o.code ?? o.value ?? o.label ?? '');
  }
  return String(value).split(' - ')[0].trim().replace(/\s+/g, ' ').toUpperCase();
}

function matchesWhere(row: TableRow, where: TablePrefill['where']): boolean {
  if (!where) return true;
  const cell = row[where.column];
  if (typeof where.equals === 'boolean') return (cell === true || cell === 'true' || cell === 'Sí') === where.equals;
  return cellKey(cell) === cellKey(where.equals);
}

function isBlank(v: unknown): boolean {
  return v === undefined || v === null || (typeof v === 'string' && v.trim() === '');
}

/** Rows the source asks for (before removing the ones the target already has). */
function wantedRows(rule: TablePrefill, source: TableRow[]): TableRow[] {
  const out: TableRow[] = [];
  for (const src of source) {
    if (!matchesWhere(src, rule.where)) continue;
    if (rule.copy.some((c) => isBlank(src[c]))) continue; // an unfinished source row is not copied
    const base: TableRow = {};
    for (const c of rule.copy) base[c] = src[c];
    if (rule.expand && !rule.copy.includes(rule.expand.column)) {
      for (const v of rule.expand.values) out.push({ ...base, [rule.expand.column]: v });
    } else {
      out.push(base);
    }
  }
  return out;
}

function identity(rule: TablePrefill, row: TableRow): string {
  const cols = [...rule.copy, ...(rule.expand && !rule.copy.includes(rule.expand.column) ? [rule.expand.column] : [])];
  return cols.map((c) => cellKey(row[c])).join('|');
}

/**
 * Applies every prefill rule of the process to the current table values (field id → rows).
 * Returns only the target fields whose rows changed, with their full new rows.
 */
export function applyTablePrefill(fields: PrefillField[], values: Map<number, TableRow[]>): Map<number, TableRow[]> {
  const byLabel = new Map(fields.map((f) => [f.field_label.trim().toLowerCase(), f]));
  const rules = fields
    .filter((f) => f.field_type === 'table')
    .map((f) => ({ field: f, rule: parsePrefill(f.config_json) }))
    .filter((x): x is { field: PrefillField; rule: TablePrefill } => x.rule !== null);
  const current = new Map(values);
  const changed = new Map<number, TableRow[]>();

  // Chained rules (A → B → C) settle in at most «rules» passes.
  for (let pass = 0; pass <= rules.length; pass++) {
    let any = false;
    for (const { field, rule } of rules) {
      const source = byLabel.get(rule.from.trim().toLowerCase());
      if (!source || source.id === field.id || source.field_type !== 'table') continue;
      const target = current.get(field.id) ?? [];
      const have = new Set(target.map((r) => identity(rule, r)));
      const add = wantedRows(rule, current.get(source.id) ?? []).filter((r) => {
        const k = identity(rule, r);
        if (have.has(k)) return false;
        have.add(k);
        return true;
      });
      if (add.length === 0) continue;
      // Empty placeholder rows the form may have left are replaced, never real ones.
      const kept = target.filter((r) => Object.values(r).some((v) => !isBlank(v)));
      const next = [...kept, ...add].slice(0, MAX_ROWS);
      current.set(field.id, next);
      changed.set(field.id, next);
      any = true;
    }
    if (!any) break;
  }
  return changed;
}

/** Table rows of a stored value_text (helper for the server hooks). */
export function rowsOf(valueText: string | null | undefined): TableRow[] {
  return parseTableValue(valueText).rows;
}
