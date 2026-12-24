import catalogJson from './function-catalog.json';

/**
 * Permissions for every agent of every company, without a database. Shared by the API and the screen.
 *
 * A rule gives an effect to a function or an area at one level: global, company, template, agent or person. The strictest
 * effect of all levels wins: block, then ask for approval, then allow. What nobody allows is denied, and so is a function
 * that the catalog does not know. The runtimes have the same engine in Python; both pass access-contract.json.
 */

export const LEVELS = ['global', 'company', 'template', 'agent', 'person'] as const;
export const EFFECTS = ['deny', 'confirm', 'allow'] as const;
export type Level = (typeof LEVELS)[number];
export type Effect = (typeof EFFECTS)[number];
export type Kind = 'read' | 'write' | 'external';

export interface AccessFunction {
  id: string;
  area: string;
  label: string;
  kind: Kind;
  /** The data belongs to a company. */
  by_company?: boolean;
  /** It uses the account of the person who writes. */
  identity?: boolean;
  /** Always available, such as answering in the conversation. */
  always?: boolean;
}

export interface AccessCatalog {
  version: number;
  areas: Array<{ id: string; label: string }>;
  functions: AccessFunction[];
  companies: Record<string, string>;
  tools: string[][];
}

export const CATALOG = catalogJson as AccessCatalog;
export const COMPANIES = [...new Set(Object.values(CATALOG.companies))];

export interface AccessRule {
  id: number;
  scope: Level;
  /** Company, template or agent code; "*" for global, and for a person in every agent. */
  key: string;
  person: string | null;
  target_kind: 'all' | 'area' | 'function';
  target: string;
  /** Company of the data, or "*". */
  company: string;
  effect: Effect;
  ends_at: string | null;
}

export interface AccessProfile {
  agent: string;
  owner: string | null;
  users: string[];
  companies: string[];
  template: string | null;
}

export type Origin = Level | 'always' | 'unclassified' | 'not-authorized' | 'nobody-allows';
export interface AccessAnswer {
  effect: Effect;
  origin: Origin;
  rule: number | null;
}

const BY_ID = new Map(CATALOG.functions.map((f) => [f.id, f]));

/** (function, company) of a tool by its technical name. Null: nobody classified it yet. */
export function classify(tool: string): { fn: string | null; company: string | null } {
  for (const [pattern, fn] of CATALOG.tools) {
    const match = new RegExp(`^(?:${pattern})$`).exec(tool);
    if (match) return { fn, company: match.slice(1).map((g) => CATALOG.companies[g]).find(Boolean) ?? null };
  }
  return { fn: null, company: null };
}

function reaches(rule: AccessRule, profile: AccessProfile, person: string | null): boolean {
  if (rule.scope === 'global') return true;
  if (rule.scope === 'company') return profile.companies.includes(rule.key);
  if (rule.scope === 'template') return rule.key === profile.template;
  if (rule.key !== '*' && rule.key !== profile.agent) return false;
  return rule.scope === 'agent' || (person !== null && rule.person === person);
}

/** `person` is who writes, or the owner when nobody writes (a scheduled task). */
export function decide(rules: AccessRule[], profile: AccessProfile, fn: string | null, company: string | null, person: string | null, now = new Date()): AccessAnswer {
  const info = fn ? BY_ID.get(fn) : undefined;
  if (!info) return { effect: 'deny', origin: 'unclassified', rule: null };
  if (info.always) return { effect: 'allow', origin: 'always', rule: null };
  if (person === null || (person !== profile.owner && !profile.users.includes(person))) return { effect: 'deny', origin: 'not-authorized', rule: null };
  // Without a known company, a rule for one company still counts when it restricts, and never when it allows.
  const unknown = Boolean(info.by_company) && company === null;
  const hits = rules.filter(
    (r) =>
      (r.ends_at === null || new Date(r.ends_at).getTime() > now.getTime()) && reaches(r, profile, person) &&
      (r.target_kind === 'all' || r.target === (r.target_kind === 'function' ? fn : info.area)) &&
      (r.company === '*' || r.company === company || (unknown && r.effect !== 'allow'))
  );
  // A general "ask for approval" makes a permission stricter. It never gives one that nobody allowed.
  const granted = hits.some((r) => r.effect === 'allow' || (r.effect === 'confirm' && LEVELS.indexOf(r.scope) >= 2));
  for (const effect of granted ? EFFECTS : (['deny'] as const)) {
    const found = hits.filter((r) => r.effect === effect).sort((a, b) => LEVELS.indexOf(a.scope) - LEVELS.indexOf(b.scope) || a.id - b.id);
    if (found.length) return { effect, origin: found[0].scope, rule: found[0].id };
  }
  return { effect: 'deny', origin: 'nobody-allows', rule: null };
}
