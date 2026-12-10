/**
 * Who may use a data source (pure). A data_source_access row matches a user
 * when EVERY non-null criterion matches; a row with all criteria NULL means
 * "any user with the "Mis tableros" menu". No row = nobody (fails closed).
 *
 * This only decides whether the source can be USED; which ROWS come back is
 * decided by the source resolver with the viewer identity (row filter).
 */
import type { AccessRule, CatalogEntry, UserFacts } from './types';

export function ruleMatches(rule: AccessRule, facts: UserFacts): boolean {
  if (rule.userId !== null && rule.userId !== facts.userId) return false;
  if (rule.userRole !== null && rule.userRole.trim().toLowerCase() !== (facts.role ?? '').trim().toLowerCase()) return false;
  if (rule.companyId !== null && !facts.companyIds.includes(rule.companyId)) return false;
  if (rule.departmentId !== null && !facts.departmentIds.includes(rule.departmentId)) return false;
  if (rule.subprocessId !== null) {
    const has = facts.subprocesses.some(
      (s) => s.subprocessId === rule.subprocessId && (rule.companyId === null || s.companyId === rule.companyId)
    );
    if (!has) return false;
  }
  return true;
}

/** Source usable by the user: active, company scope satisfied and at least one matching rule. */
export function isSourceAllowed(entry: CatalogEntry, rules: readonly AccessRule[], facts: UserFacts): boolean {
  if (!entry.active) return false;
  if (entry.companyScope === 'fixed') {
    if (entry.companyId === null || !facts.companyIds.includes(entry.companyId)) return false;
  } else if (facts.companyIds.length === 0) {
    return false;
  }
  return rules.some((r) => r.sourceId === entry.id && ruleMatches(r, facts));
}

export function allowedSourceKeys(catalog: readonly CatalogEntry[], rules: readonly AccessRule[], facts: UserFacts): Set<string> {
  return new Set(catalog.filter((e) => isSourceAllowed(e, rules, facts)).map((e) => e.key));
}
