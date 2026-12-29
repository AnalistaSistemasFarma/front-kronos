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
 * - A row the area already has (same copied/expanded values) is never touched: what an area wrote is
 *   never overwritten.
 * - Each copied row is REMEMBERED (table request_form_table_prefill, 2026-12-29): if the area deletes it
 *   (e.g. the product has no insert), it is not copied again.
 * - When the source no longer asks for a copied row (Planeación unmarks «¿Falta material?», a product
 *   leaves the order) the row is removed only if the area did not fill anything in it; then it is
 *   forgotten, so it comes back if the source asks for it again.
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

function keyColumns(rule: TablePrefill): string[] {
  return [...rule.copy, ...(rule.expand && !rule.copy.includes(rule.expand.column) ? [rule.expand.column] : [])];
}

function identity(rule: TablePrefill, row: TableRow): string {
  return keyColumns(rule).map((c) => cellKey(row[c])).join('|');
}

/** True when the area wrote nothing in the row besides the copied values. */
function untouched(rule: TablePrefill, row: TableRow): boolean {
  const own = new Set(keyColumns(rule));
  return Object.entries(row).every(([k, v]) => own.has(k) || isBlank(v) || v === false);
}

/** Copied row keys per target field (field id → keys). */
export type PrefillMemory = Map<number, Set<string>>;

export type PrefillResult = {
  /** Target fields whose rows changed, with their full new rows. */
  rows: Map<number, TableRow[]>;
  /** Keys copied now (to remember) and keys released (rows removed because the source dropped them). */
  remembered: Map<number, string[]>;
  forgotten: Map<number, string[]>;
  /** Copied keys per target after this run (what the memory must hold now). */
  memory: PrefillMemory;
};

/**
 * Applies every prefill rule of the process to the current table values (field id → rows), without
 * memory: rows are only added (used where no memory is stored, and by the tests of the basic rules).
 */
export function applyTablePrefill(fields: PrefillField[], values: Map<number, TableRow[]>): Map<number, TableRow[]> {
  return applyTablePrefillWithMemory(fields, values, null).rows;
}

/**
 * Same as applyTablePrefill, remembering the copied rows: with «memory» (keys copied before) a row the
 * area deleted is not copied again, and a copied row the source no longer asks for is removed if untouched.
 */
export function applyTablePrefillWithMemory(
  fields: PrefillField[],
  values: Map<number, TableRow[]>,
  memory: PrefillMemory | null
): PrefillResult {
  const byLabel = new Map(fields.map((f) => [f.field_label.trim().toLowerCase(), f]));
  const rules = fields
    .filter((f) => f.field_type === 'table')
    .map((f) => ({ field: f, rule: parsePrefill(f.config_json) }))
    .filter((x): x is { field: PrefillField; rule: TablePrefill } => x.rule !== null);
  const current = new Map(values);
  const changed = new Map<number, TableRow[]>();
  const known: PrefillMemory = new Map([...(memory ?? new Map<number, Set<string>>())].map(([k, v]) => [k, new Set(v)]));
  const remembered = new Map<number, string[]>();
  const forgotten = new Map<number, string[]>();
  const note = (m: Map<number, string[]>, id: number, key: string) => m.set(id, [...(m.get(id) ?? []), key]);

  // Chained rules (A → B → C) settle in at most «rules» passes.
  for (let pass = 0; pass <= rules.length; pass++) {
    let any = false;
    for (const { field, rule } of rules) {
      const source = byLabel.get(rule.from.trim().toLowerCase());
      if (!source || source.id === field.id || source.field_type !== 'table') continue;
      const target = current.get(field.id) ?? [];
      const wanted = wantedRows(rule, current.get(source.id) ?? []);
      const wantedKeys = new Set(wanted.map((r) => identity(rule, r)));
      const copied = memory ? (known.get(field.id) ?? new Set<string>()) : null;

      // A copied row the source no longer asks for leaves, unless the area already worked on it.
      let removed = false;
      const remaining = target.filter((r) => {
        const k = identity(rule, r);
        if (!copied || !copied.has(k) || wantedKeys.has(k) || !untouched(rule, r)) return true;
        copied.delete(k);
        note(forgotten, field.id, k);
        removed = true;
        return false;
      });

      const have = new Set(remaining.map((r) => identity(rule, r)));
      const add = wanted.filter((r) => {
        const k = identity(rule, r);
        if (have.has(k)) {
          // Already in the table (copied before the memory existed, or typed): remember it from now on.
          if (copied && !copied.has(k)) {
            copied.add(k);
            note(remembered, field.id, k);
          }
          return false;
        }
        have.add(k);
        if (copied?.has(k)) return false; // copied before and deleted by the area: respected
        copied?.add(k);
        if (copied) note(remembered, field.id, k);
        return true;
      });
      if (copied) known.set(field.id, copied);
      if (add.length === 0 && !removed) continue;
      // Empty placeholder rows the form may have left are replaced, never real ones.
      const kept = add.length ? remaining.filter((r) => Object.values(r).some((v) => !isBlank(v))) : remaining;
      const next = [...kept, ...add].slice(0, MAX_ROWS);
      current.set(field.id, next);
      changed.set(field.id, next);
      any = true;
    }
    if (!any) break;
  }
  return { rows: changed, remembered, forgotten, memory: known };
}

/** Table rows of a stored value_text (helper for the server hooks). */
export function rowsOf(valueText: string | null | undefined): TableRow[] {
  return parseTableValue(valueText).rows;
}
