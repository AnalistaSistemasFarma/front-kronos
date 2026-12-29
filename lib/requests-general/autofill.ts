import { TABLE_FIELD_TYPE, type TableRow } from './tableField';
import type { FieldValue, FieldValues, FormField } from './requestForm';

/**
 * AUTOFILL of the create-request form from a master list (2026-12-28, export clarification): choosing the
 * customer proposes country/Incoterm/destination; choosing an item in a table proposes its presentation,
 * holder… Configured per field in config_json, next to the table columns:
 *
 *   "autofill": { "source": "export_customer_product", "role": "customer",
 *                 "fill": { "País": "country", "Incoterm": "incoterm" } }
 *   "autofill": { "source": "export_customer_product", "role": "item", "match": "articulo",
 *                 "columns": { "presentacion": "presentation" }, "fill": { "País": "country" } }
 *
 * «fill» maps OTHER fields of the form (by label) to master keys; «columns» maps cells of the same row.
 * Only EMPTY values are filled: whatever the person typed or chose is never replaced.
 */

export const AUTOFILL_SOURCES = ['export_customer_product'] as const;
export type AutofillSource = (typeof AUTOFILL_SOURCES)[number];

export type AutofillRule = {
  source: AutofillSource;
  role: 'customer' | 'item';
  /** Item column of the table (role item). */
  match?: string;
  columns?: Record<string, string>;
  fill?: Record<string, string>;
};

/** Values proposed by the master for one customer or item (master key → value). */
export type AutofillValues = Record<string, string | undefined>;

const isStringMap = (v: unknown): v is Record<string, string> =>
  !!v && typeof v === 'object' && !Array.isArray(v) && Object.values(v).every((x) => typeof x === 'string');

export function parseAutofill(configJson: string | null | undefined): AutofillRule | null {
  if (!configJson) return null;
  let raw: unknown;
  try {
    raw = JSON.parse(configJson);
  } catch {
    return null;
  }
  const a = (raw as { autofill?: Record<string, unknown> } | null)?.autofill;
  if (!a || typeof a !== 'object') return null;
  if (!AUTOFILL_SOURCES.includes(a.source as AutofillSource)) return null;
  if (a.role !== 'customer' && a.role !== 'item') return null;
  if (a.role === 'item' && (typeof a.match !== 'string' || !a.match)) return null;
  return {
    source: a.source as AutofillSource,
    role: a.role,
    match: typeof a.match === 'string' ? a.match : undefined,
    columns: isStringMap(a.columns) ? a.columns : undefined,
    fill: isStringMap(a.fill) ? a.fill : undefined,
  };
}

/** Upper case without accents or punctuation, to compare a master value with an option label. */
export function looseText(value: unknown): string {
  return String(value ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, ' ')
    .trim();
}

const isEmptyValue = (v: FieldValue | undefined) =>
  v === undefined || v === null || (typeof v === 'string' && v.trim() === '') || (Array.isArray(v) && v.length === 0);

/** Value to store in a field for a master text: the option id for a list, the text for the rest. */
export function valueForField(field: FormField, text: string): FieldValue | undefined {
  const clean = text.trim();
  if (!clean) return undefined;
  if (field.field_type === 'select') {
    const want = looseText(clean);
    const option = field.options.find((o) => looseText(o.option_label) === want)
      // «PUERTO CORINTO» against an option «Puerto Corinto (Nicaragua)».
      ?? field.options.find((o) => looseText(o.option_label).startsWith(`${want} `));
    return option?.id;
  }
  if (field.field_type === 'text' || field.field_type === 'textarea') return clean;
  return undefined; // dates, numbers, SAP lists and tables are not filled from text
}

/** Header fields to fill (only the empty ones) from «fill» of a rule. */
export function headerUpdates(fields: FormField[], values: FieldValues, rule: AutofillRule, found: AutofillValues): FieldValues {
  const out: FieldValues = {};
  for (const [label, key] of Object.entries(rule.fill ?? {})) {
    const field = fields.find((f) => looseText(f.field_label) === looseText(label));
    if (!field || !isEmptyValue(values[field.id]) || out[field.id] !== undefined) continue;
    const v = valueForField(field, found[key] ?? '');
    if (v !== undefined) out[field.id] = v;
  }
  return out;
}

/** Rows with the empty cells of each row filled from what its item proposes; null when nothing changes. */
export function rowUpdates(rows: TableRow[], rule: AutofillRule, byItem: (item: unknown, index: number) => AutofillValues | undefined): TableRow[] | null {
  if (!rule.match || !rule.columns) return null;
  let changed = false;
  const next = rows.map((row, index) => {
    const found = byItem(row[rule.match!], index);
    if (!found) return row;
    let copy: TableRow | null = null;
    for (const [column, key] of Object.entries(rule.columns!)) {
      const current = row[column];
      const text = (found[key] ?? '').trim();
      if (!text || (current !== undefined && current !== null && String(current).trim() !== '')) continue;
      copy = copy ?? { ...row };
      copy[column] = text;
    }
    if (!copy) return row;
    changed = true;
    return copy;
  });
  return changed ? next : null;
}

/** Fields of the form that ask for autofill, with their rule. */
export function autofillFields(fields: FormField[]): { field: FormField; rule: AutofillRule }[] {
  const out: { field: FormField; rule: AutofillRule }[] = [];
  for (const field of fields) {
    const rule = parseAutofill(field.config_json);
    if (!rule) continue;
    if (rule.role === 'item' && field.field_type !== TABLE_FIELD_TYPE) continue;
    out.push({ field, rule });
  }
  return out;
}

/** SAP code of an item value («PTAM0157 - AMPICILINA» → «PTAM0157»). */
export function itemCode(value: unknown): string {
  return String(value ?? '').split(' - ')[0].trim().toUpperCase();
}
