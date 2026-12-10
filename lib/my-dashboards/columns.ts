/**
 * Column projection (pure). Defense in depth on top of each resolver: only the
 * columns listed in data_source.allowed_columns leave the server, and a column
 * whose key looks sensitive (costs, margins, purchase prices, payroll, personal
 * data, secrets) is dropped even if the catalog lists it by mistake.
 */
import type { SourceDataset } from './types';

export const SENSITIVE_COLUMN_PATTERN =
  /(cost|margin|gross_?profit|profit|purchase|stock_?price|salary|payroll|wage|identification|document_?number|phone|e_?mail|address|birth|password|secret|token)/i;

export function isSensitiveColumn(key: string): boolean {
  return SENSITIVE_COLUMN_PATTERN.test(key);
}

export function projectDataset(dataset: SourceDataset, allowedColumns: readonly string[]): SourceDataset {
  const allowed = new Set(allowedColumns.map((c) => c.trim().toLowerCase()).filter(Boolean));
  const columns = dataset.columns.filter((c) => allowed.has(c.key.toLowerCase()) && !isSensitiveColumn(c.key));
  const keys = columns.map((c) => c.key);
  const rows = dataset.rows.map((row) => {
    const out: Record<string, string | number | null> = {};
    for (const k of keys) out[k] = row[k] ?? null;
    return out;
  });
  return { ...dataset, columns, rows };
}
