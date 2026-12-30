import { CATALOG, COMPANIES, EFFECTS, LEVELS, type AccessRule, type Effect, type Level, type Origin } from './engine';

/** Templates, words for the screen and form rules. Nothing here names a person or an agent. */

export const TEMPLATES: Record<string, string> = {
  purchasing: 'Compras', sales: 'Ventas', treasury: 'Tesorería', quality: 'Calidad', 'human-resources': 'Talento Humano', it: 'Tecnología',
  regulatory: 'Asuntos Regulatorios', logistics: 'Logística', executive: 'Gerencia',
};
export const RUNTIMES: Record<string, string> = { strands: 'Strands', 'claude-code': 'Claude Code', openclaw: 'openclaw', unknown: 'Sin identificar' };
export const LEVEL_LABEL: Record<Level, string> = { global: 'Todos los agentes', company: 'Empresa', template: 'Plantilla', agent: 'Este agente', person: 'Persona' };
export const EFFECT_WORD: Record<Effect, string> = { deny: 'Bloqueado', confirm: 'Pide aprobación', allow: 'Permitido' };
export const EFFECT_TINT: Record<Effect, string> = { deny: 'red', confirm: 'orange', allow: 'green' };

export function originText(origin: Origin, rule: AccessRule | undefined): string {
  if (origin === 'always') return 'Siempre disponible';
  if (origin === 'unclassified') return 'Función sin clasificar';
  if (origin === 'not-authorized') return 'La persona no está autorizada en este agente';
  if (origin === 'nobody-allows') return 'Nadie lo ha permitido';
  if (!rule) return LEVEL_LABEL[origin];
  if (origin === 'company') return `Regla de la empresa ${rule.key}`;
  if (origin === 'template') return `Plantilla ${TEMPLATES[rule.key] ?? rule.key}`;
  if (origin === 'person') return `Regla para ${rule.person}`;
  return origin === 'global' ? 'Regla para todos los agentes' : 'Regla de este agente';
}

export function targetText(rule: Pick<AccessRule, 'target_kind' | 'target'>): string {
  if (rule.target_kind === 'all') return 'Todas las funciones';
  if (rule.target_kind === 'area') return `Área ${CATALOG.areas.find((a) => a.id === rule.target)?.label ?? rule.target}`;
  return CATALOG.functions.find((f) => f.id === rule.target)?.label ?? rule.target;
}

export function scopeText(rule: Pick<AccessRule, 'scope' | 'key' | 'person'>, agentName: (code: string) => string): string {
  if (rule.scope === 'global') return 'Todos los agentes';
  if (rule.scope === 'company') return `Agentes de ${rule.key}`;
  if (rule.scope === 'template') return `Plantilla ${TEMPLATES[rule.key] ?? rule.key}`;
  const agent = rule.key === '*' ? 'todos los agentes' : agentName(rule.key);
  return rule.scope === 'agent' ? agent : `${rule.person} en ${agent}`;
}

export type RuleForm = Omit<AccessRule, 'id'> & { reason: string };

/** Validates the form. The messages are for the administrator. */
export function validateAccessRule(body: Record<string, unknown>, agents: string[], now = new Date(), companies: string[] = COMPANIES): { value: RuleForm } | { error: string } {
  const scope = LEVELS.find((l) => l === body.scope);
  if (!scope) return { error: 'Escoja a quién se aplica la regla.' };
  const key = scope === 'global' ? '*' : String(body.key ?? '');
  if (scope === 'company' && !companies.includes(key)) return { error: 'Escoja la empresa.' };
  if (scope === 'template' && !TEMPLATES[key]) return { error: 'Escoja la plantilla.' };
  if (scope === 'agent' && !agents.includes(key)) return { error: 'Escoja el agente.' };
  if (scope === 'person' && key !== '*' && !agents.includes(key)) return { error: 'Escoja el agente.' };
  const person = scope === 'person' ? String(body.person ?? '').trim().toLowerCase() : null;
  if (scope === 'person' && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(person ?? '')) return { error: 'Escoja la persona.' };
  const effect = EFFECTS.find((e) => e === body.effect);
  if (!effect) return { error: 'Escoja el efecto.' };
  const kind = body.target_kind;
  if (kind !== 'all' && kind !== 'area' && kind !== 'function') return { error: 'Escoja la función o el área.' };
  const target = kind === 'all' ? '*' : String(body.target ?? '');
  if (kind === 'area' && !CATALOG.areas.some((a) => a.id === target)) return { error: 'Escoja el área.' };
  const fn = CATALOG.functions.find((f) => f.id === target);
  if (kind === 'function' && !fn) return { error: 'Escoja la función.' };
  if (kind === 'function' && fn?.always) return { error: 'Esa función siempre está disponible.' };
  // Everything at once can be blocked, never allowed: a new function would open by itself.
  if (kind === 'all' && effect !== 'deny') return { error: 'Solo se puede bloquear todo de una vez. Para permitir, escoja funciones o áreas.' };
  const company = String(body.company ?? '*');
  if (company !== '*' && !companies.includes(company)) return { error: 'Escoja la empresa de los datos.' };
  if (company !== '*' && fn && !fn.by_company) return { error: 'Esa función no trabaja por empresa.' };
  const reason = typeof body.reason === 'string' ? body.reason.replace(/\s+/g, ' ').trim().slice(0, 300) : '';
  if (!reason) return { error: 'Escriba el motivo.' };
  let ends_at: string | null = null;
  if (body.ends_at) {
    const ends = new Date(String(body.ends_at));
    if (!(ends.getTime() > now.getTime())) return { error: 'La fecha final debe ser posterior a hoy.' };
    ends_at = ends.toISOString();
  }
  return { value: { scope, key, person, target_kind: kind, target, company, effect, ends_at, reason } };
}

/** Company names of the database -> code of the catalog. */
export function companyCode(name: string, companies: string[] = COMPANIES): string | null {
  const plain = name.normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase();
  if (companies.includes('OLP') && /ONE ?LATAM/.test(plain)) return 'OLP';
  return companies.find((c) => new RegExp(`\\b${c.replace(/_/g, '[ _-]')}\\b`).test(plain)) ?? null;
}
