/**
 * Text formats of catalog columns (pure): data_catalog_field.hierarchies ("key:level,...") and
 * data_catalog_row_rule.mapping (JSON).
 */
import type { RowRuleMapping } from './types';

export function parseHierarchies(value: string | null): Array<{ key: string; level: number }> {
  return (value ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
    .map((s) => {
      const [key, level] = s.split(':');
      return { key: (key ?? '').trim(), level: Number(level) };
    })
    .filter((h) => h.key && Number.isInteger(h.level));
}

export function formatHierarchies(list: ReadonlyArray<{ key: string; level: number }>): string | null {
  return list.length ? list.map((h) => `${h.key}:${h.level}`).join(',') : null;
}

export function parseMapping(value: string | null): RowRuleMapping {
  if (!value) return {};
  try {
    const raw = JSON.parse(value) as Record<string, unknown>;
    const out: RowRuleMapping = {};
    if (Array.isArray(raw.companies)) out.companies = raw.companies.map(Number).filter((n) => Number.isInteger(n) && n > 0);
    if (raw.list === true) out.list = true;
    if (Array.isArray(raw.values)) out.values = raw.values.filter((v): v is string | number => typeof v === 'string' || typeof v === 'number');
    return out;
  } catch {
    return {};
  }
}

