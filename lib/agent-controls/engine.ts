/**
 * Agent controls: decision engine and form rules, without a database. Shared by the API and the screen.
 *
 * The agent runtime has the same engine in Python. Both must pass contract.json, so the "try it" answer of the
 * screen and the real decision cannot drift. Change the contract file in the two repositories at the same time.
 *
 * Order: the base policy of the runtime is the ceiling. Then deny wins over confirm, and confirm over allow.
 */

export type Effect = 'deny' | 'confirm' | 'allow';
export type Access = 'read' | 'write';

export interface BaseRule {
  id: string;
  effect: Effect;
  persons: string[];
  tools: string[];
  companies: string[];
  access: Access[];
}

/** Something that an agent reaches, by name. Never a key or its hash. */
export interface Connection {
  company: string;
  kind: 'site' | 'folder' | 'file' | 'drive' | 'mailbox' | 'calendar' | 'transcripts' | 'recordings' | 'chats';
  name: string;
  access: Access;
  /** Who enforces the limit: the connector, the agent itself, or nobody. */
  limited_by: 'server' | 'runtime' | 'none';
  switch?: { kind: 'tool' | 'group'; target: string };
}

/** Ceiling of the runtime: which kinds of resource an administrator may open for this agent, where and how. */
export interface Grantable {
  kind: string;
  /** company -> who enforces the list: its connector, or only the agent. */
  companies: Record<string, 'server' | 'runtime'>;
  access: Access[];
  /** company -> can it be limited to one folder? */
  folders: Record<string, boolean>;
  /** company -> mail domain, for a resource that is the account of a person. */
  domains?: Record<string, string>;
}

/** What the runtime publishes: the versioned base policy with names for people. */
export interface Catalog {
  policy_id: string;
  companies: string[];
  /** `no_connector`: companies where the connector of this area does not exist. */
  groups: Array<{ id: string; label: string; no_connector?: string[] }>;
  tools: Array<{ name: string; label: string; group: string; access: Access; needs_company: boolean; company_from?: 'record'; note?: string }>;
  rules: BaseRule[];
  connections?: Connection[];
  /** Asked for by people and not available in this agent. */
  not_connected?: string[];
  /** Topics of the notes that the agent wrote to lend, with how many there are. */
  memory_topics?: Array<{ topic: string; notes: number }>;
  grantable?: Grantable[];
}

export interface ControlRule {
  id: number;
  person: string;
  target_kind: 'all' | 'group' | 'tool';
  target: string;
  company: string;
  access: Access | '*';
  effect: Effect;
  /** ISO UTC, or null when it has no end. */
  ends_at: string | null;
}

export interface Question {
  person: string;
  tool: string;
  company: string | null;
}

export interface Answer {
  effect: Effect;
  /** Id of a base rule, "control:<id>", or the kind of refusal. */
  rule: string;
}

const NO_COMPANY = 'none';
const UNKNOWN_COMPANY = '<unknown>';

/** Works by company: as an argument of the call, or as a property of the record that comes back. */
export const byCompany = (tool: Catalog['tools'][number]) => tool.needs_company || tool.company_from === 'record';

/** The company a rule is compared with. A record without a company is unknown, not "none". */
function companyOf(tool: Catalog['tools'][number], q: Question): string {
  if (tool.company_from === 'record') return q.company || UNKNOWN_COMPANY;
  return tool.needs_company ? (q.company ?? '') : NO_COMPANY;
}

const any = (list: string[], value: string) => list.includes('*') || list.includes(value);

export function evaluateBase(catalog: Catalog, q: Question): Answer {
  const tool = catalog.tools.find((t) => t.name === q.tool);
  if (!tool) return { effect: 'deny', rule: 'unknown-tool' };
  const company = companyOf(tool, q);
  if (company !== NO_COMPANY && company !== UNKNOWN_COMPANY && !catalog.companies.includes(company)) return { effect: 'deny', rule: 'unknown-company' };
  const person = q.person.trim().toLowerCase();
  if (!person) return { effect: 'deny', rule: 'missing-identity' };
  const hits = catalog.rules.filter(
    (r) => any(r.persons, person) && any(r.tools, tool.name) && (company === UNKNOWN_COMPANY || any(r.companies, company)) && r.access.includes(tool.access)
  );
  for (const effect of ['deny', 'confirm', 'allow'] as const) {
    const hit = hits.find((r) => r.effect === effect);
    if (hit) return { effect, rule: hit.id };
  }
  return { effect: 'deny', rule: 'default-deny' };
}

export function isLive(rule: Pick<ControlRule, 'ends_at'>, now: Date): boolean {
  return !rule.ends_at || new Date(rule.ends_at).getTime() > now.getTime();
}

function matches(rule: ControlRule, tool: Catalog['tools'][number], q: Question): boolean {
  return (
    (rule.person === '*' || rule.person === q.person.trim().toLowerCase()) &&
    (rule.target_kind === 'all' || rule.target === (rule.target_kind === 'group' ? tool.group : tool.name)) &&
    (rule.access === '*' || rule.access === tool.access)
  );
}

export function evaluate(catalog: Catalog, rules: ControlRule[], q: Question, now: Date = new Date()): Answer {
  const base = evaluateBase(catalog, q);
  if (base.effect === 'deny') return base;
  const tool = catalog.tools.find((t) => t.name === q.tool)!;
  const company = companyOf(tool, q);
  const matching = rules.filter((r) => isLive(r, now) && matches(r, tool, q)).sort((a, b) => a.id - b.id);
  const hits = matching.filter((r) => r.company === '*' || r.company === company);
  // A record without a known company could belong to the restricted one.
  if (company === UNKNOWN_COMPANY && !hits.some((r) => r.effect === 'deny') && matching.some((r) => r.company !== '*' && r.effect !== 'allow')) {
    return { effect: 'deny', rule: 'unknown-company' };
  }
  for (const effect of ['deny', 'confirm', 'allow'] as const) {
    const hit = hits.find((r) => r.effect === effect);
    if (hit) return effect === 'allow' && base.effect === 'allow' ? base : { effect, rule: `control:${hit.id}` };
  }
  return base;
}

export type RuleInput = Omit<ControlRule, 'id'> & { reason: string };

export const REASON_MAX = 300;
/** Ceiling and default of the daily turns. The runtime detects a loop by minutes, not with this total. */
export const TURNS_MAX = 5000;

const oneOf = <T extends string>(value: unknown, options: readonly T[]): T | null => (options.includes(value as T) ? (value as T) : null);

/** Validates the form. The messages are for the administrator. */
export function validateRule(catalog: Catalog, body: Record<string, unknown> | null, now: Date = new Date()): { value: RuleInput } | { error: string } {
  const person = String(body?.person ?? '').trim().toLowerCase();
  if (person !== '*' && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(person)) return { error: 'Elija una persona o "Todas las personas".' };
  const target_kind = oneOf(body?.target_kind, ['all', 'group', 'tool'] as const);
  if (!target_kind) return { error: 'Elija a qué se aplica la regla.' };
  const target = target_kind === 'all' ? '*' : String(body?.target ?? '');
  const known = target_kind === 'group' ? catalog.groups.map((g) => g.id) : catalog.tools.map((t) => t.name);
  if (target_kind !== 'all' && !known.includes(target)) return { error: 'Esa función no existe en la política base del agente. No se puede habilitar desde aquí.' };
  const company = String(body?.company ?? '*');
  if (company !== '*' && !catalog.companies.includes(company)) return { error: 'Elija una empresa de la lista.' };
  const access = oneOf(body?.access, ['read', 'write', '*'] as const);
  const effect = oneOf(body?.effect, ['deny', 'confirm', 'allow'] as const);
  if (!access || !effect) return { error: 'Elija el acceso y el efecto.' };
  const reason = String(body?.reason ?? '').replace(/\p{Cc}+/gu, ' ').replace(/\s+/g, ' ').trim();
  if (!reason) return { error: 'Escriba el motivo.' };
  if (reason.length > REASON_MAX) return { error: `El motivo admite máximo ${REASON_MAX} caracteres.` };
  let ends_at: string | null = null;
  if (body?.ends_at) {
    const end = new Date(String(body.ends_at));
    if (Number.isNaN(end.getTime()) || end.getTime() <= now.getTime()) return { error: 'La fecha de fin debe ser posterior a este momento.' };
    ends_at = end.toISOString();
  }
  const value: RuleInput = { person, target_kind, target, company, access, effect, reason, ends_at };
  if (company !== '*' && !affectedTools(catalog, value).length) return { error: 'Esa función no trabaja por empresa. Elija "Todas las empresas".' };
  if (!affectedTools(catalog, value).length) return { error: 'La regla no afecta ninguna función. Revise el acceso elegido.' };
  if (effect === 'allow') {
    const problem = allowProblem(catalog, value);
    if (problem) return { error: problem };
  }
  return { value };
}

/** Tools that a rule can reach, whoever the person is. */
export function affectedTools(catalog: Catalog, rule: Omit<ControlRule, 'id' | 'effect' | 'ends_at'>): Catalog['tools'] {
  return catalog.tools.filter(
    (t) =>
      (rule.target_kind === 'all' || rule.target === (rule.target_kind === 'group' ? t.group : t.name)) &&
      (rule.access === '*' || rule.access === t.access) &&
      (rule.company === '*' || byCompany(t))
  );
}

/** An allow only removes a confirmation that the base policy asks for. It never opens something new. */
function allowProblem(catalog: Catalog, rule: RuleInput): string | null {
  if (rule.person === '*') return 'Un permiso nuevo debe ser para una persona concreta.';
  const companies = rule.company === '*' ? catalog.companies : [rule.company];
  const effects = affectedTools(catalog, rule).flatMap((t) =>
    (byCompany(t) ? companies : [null]).map((company) => evaluateBase(catalog, { person: rule.person, tool: t.name, company }).effect)
  );
  if (effects.includes('deny')) return 'La política base no le da ese acceso a esa persona. La pantalla no puede superar ese límite: se cambia en el código, con revisión.';
  if (!effects.includes('confirm')) return 'La política base ya lo permite. No hace falta una regla.';
  return null;
}

/** What a switch turns off: a function, an area or everything, for one company or for all. */
export interface SwitchScope {
  target_kind: ControlRule['target_kind'];
  target: string;
  company: string;
}

export const SWITCH_REASON = 'Revocado con el interruptor.';

const isSwitchRule = (r: ControlRule, now: Date) => r.effect === 'deny' && r.person === '*' && r.access === '*' && isLive(r, now);

/** The rules that this exact switch created, or equal ones. Turning it on again retires them. */
export function switchRules<T extends ControlRule>(rules: T[], scope: SwitchScope, now: Date = new Date()): T[] {
  return rules.filter((r) => isSwitchRule(r, now) && r.target_kind === scope.target_kind && r.target === scope.target && r.company === scope.company);
}

/** The rule that blocks everything inside the scope, exact or wider. */
export function blockingRule<T extends ControlRule>(catalog: Catalog, rules: T[], scope: SwitchScope, now: Date = new Date()): T | null {
  const group = scope.target_kind === 'tool' ? catalog.tools.find((t) => t.name === scope.target)?.group : scope.target;
  const covers = (r: ControlRule) =>
    r.target_kind === 'all' ||
    (r.target_kind === 'group' && scope.target_kind !== 'all' && r.target === group) ||
    (r.target_kind === 'tool' && scope.target_kind === 'tool' && r.target === scope.target);
  return rules.find((r) => isSwitchRule(r, now) && covers(r) && (r.company === '*' || r.company === scope.company)) ?? null;
}
