/**
 * Catalog entries of catalog sources, per viewer (pure).
 *
 * For a catalog source the columns a viewer may see come from its fields, not from
 * data_source.allowed_columns: normal fields for everyone who may use the source, plus the
 * 'sensitive' fields only when a data_source_access row that matches the viewer has
 * can_view_sensitive = 1. 'blocked' fields never appear.
 */
import { ruleMatches } from '../my-dashboards/access-rules';
import type { AccessRule, CatalogEntry, UserFacts } from '../my-dashboards/types';
import type { BuiltCatalogSource } from './source-factory';

/** The data_source row of a catalog source, with the columns of its fields (no sensitive ones). */
export function baseCatalogEntry(entry: CatalogEntry, built: BuiltCatalogSource): CatalogEntry {
  return { ...entry, allowedColumns: [...built.normalKeys], maxRows: Math.min(entry.maxRows, built.config.maxRows) };
}

/** true when a matching access rule of the source grants sensitive fields to this user. */
export function canViewSensitive(sourceId: number, rules: readonly AccessRule[], facts: UserFacts): boolean {
  return rules.some((r) => r.sourceId === sourceId && r.canViewSensitive === true && ruleMatches(r, facts));
}

/** Entries as THIS viewer sees them: sensitive fields added only with an explicit grant. */
export function entriesForViewer(
  catalog: ReadonlyMap<string, CatalogEntry>,
  catalogSources: ReadonlyMap<string, BuiltCatalogSource>,
  rules: readonly AccessRule[],
  facts: UserFacts
): Map<string, CatalogEntry> {
  const out = new Map(catalog);
  for (const [key, entry] of catalog) {
    const built = catalogSources.get(key);
    if (!built || built.sensitiveKeys.length === 0) continue;
    if (canViewSensitive(entry.id, rules, facts)) out.set(key, { ...entry, allowedColumns: [...entry.allowedColumns, ...built.sensitiveKeys] });
  }
  return out;
}
