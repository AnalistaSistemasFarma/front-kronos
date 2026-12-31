import { createHash } from 'node:crypto';
import { validatePermission, type Permission } from './rules';
import { defaultPerDay } from './view';

/**
 * The checks of the organization chart. A line is the permission of one pair, so it follows the same rules as the list of permissions.
 * The boss of an agent gives no permission.
 */

export type OrgPermission = Permission & { from: string; to: string | null };
export interface OrgState { agents: string[]; /** Names of the agents that are in the hierarchy and not in the chart, by code. */ hidden?: Record<string, string>; bosses: Record<string, string>; permissions: OrgPermission[]; /** A pair without a stored row is open, so closing it needs a row. */ openByDefault?: boolean }
export interface OrgChange {
  bosses: Array<{ agent: string; boss: string | null }>;
  lines: Array<{ from: string; to: string; next: Omit<Permission, 'idTo'> }>;
}

export const MAX_CHANGES = 200;

/** A line that a person sees: it is open now. */
export const isLine = (p: OrgPermission, now: Date): p is OrgPermission & { to: string } => p.to !== null && !p.blocked && (p.endsAt === null || new Date(p.endsAt) > now);

/** It changes with every saved change, so nobody writes over the work of another person. */
export function orgVersion(state: Pick<OrgState, 'bosses' | 'permissions'>): string {
  const bosses = Object.entries(state.bosses).sort(([a], [b]) => (a < b ? -1 : 1));
  const permissions = state.permissions.map((p) => JSON.stringify([p.from, p.to, p.blocked, p.allTopics, p.topics, p.maxPerDay, p.endsAt])).sort();
  return createHash('sha256').update(JSON.stringify([bosses, permissions]), 'utf8').digest('hex').slice(0, 32);
}

const items = (value: unknown): Array<Record<string, unknown>> => (Array.isArray(value) ? value.map((v) => (v && typeof v === 'object' ? (v as Record<string, unknown>) : {})) : []);

/** The agents of the circle that `start` reaches, or null. */
function cycleOf(bosses: Record<string, string>, start: string): string[] | null {
  const seen: string[] = [];
  for (let at: string | undefined = start; at; at = Object.hasOwn(bosses, at) ? bosses[at] : undefined) {
    if (seen.includes(at)) return seen.slice(seen.indexOf(at));
    seen.push(at);
  }
  return null;
}

export function validateOrg(body: Record<string, unknown>, state: OrgState, guarded: string[], companies: string[], now: Date): { value: OrgChange } | { error: string } {
  const [bossItems, lineItems] = [items(body.bosses), items(body.lines)];
  if (bossItems.length + lineItems.length > MAX_CHANGES) return { error: `Guarde máximo ${MAX_CHANGES} cambios a la vez.` };
  const known = (value: unknown) => state.agents.find((code) => code === value);

  const after = { ...state.bosses };
  const bosses: OrgChange['bosses'] = [];
  for (const item of bossItems) {
    const agent = known(item.agent);
    const boss = item.boss === null ? null : known(item.boss);
    if (!agent || boss === undefined) return { error: 'Ese agente no está en el organigrama.' };
    if (agent === boss) return { error: 'Un agente no puede ser su propio jefe.' };
    if (bosses.some((b) => b.agent === agent)) return { error: 'Un agente solo tiene un jefe.' };
    bosses.push({ agent, boss });
    if (boss) after[agent] = boss;
    else delete after[agent];
  }
  for (const { agent } of bosses) {
    const cycle = cycleOf(after, agent);
    if (!cycle) continue;
    // Without the name nobody can see which agent closes the circle.
    const hidden = cycle.filter((code) => !known(code)).map((code) => state.hidden?.[code] ?? code);
    return { error: `Un agente no puede quedar a cargo de alguien de su propio equipo.${hidden.length ? ` El equipo incluye a ${hidden.join(' y ')}, que no se ve en el organigrama porque está inactivo o sin conexión. Elija otro jefe.` : ''}` };
  }

  const lines: OrgChange['lines'] = [];
  for (const item of lineItems) {
    const [from, to] = [known(item.from), known(item.to)];
    if (!from || !to) return { error: 'Ese agente no está en el organigrama.' };
    if (lines.some((l) => l.from === from && l.to === to)) return { error: 'Hay una línea repetida.' };
    const old = state.permissions.find((p) => p.from === from && p.to === to);
    if (item.open !== true) {
      // Closing keeps the row, its limit and its history. It is always possible, also when the agent became protected.
      if (old && !old.blocked) lines.push({ from, to, next: { blocked: true, allTopics: old.allTopics, topics: old.topics, maxPerDay: old.maxPerDay, endsAt: old.endsAt } });
      else if (!old && state.openByDefault && from !== to) lines.push({ from, to, next: { blocked: true, allTopics: true, topics: [], maxPerDay: defaultPerDay(true), endsAt: null } });
      continue;
    }
    if (old?.blocked && item.unblock !== true) return { error: 'Esta línea está bloqueada. Confirme que quiere quitar el bloqueo.' };
    const checked = validatePermission({ ...item, from, to, blocked: false, maxPerDay: item.maxPerDay ?? old?.maxPerDay ?? defaultPerDay(state.openByDefault) }, state.agents, guarded, companies, now);
    if ('error' in checked) return checked;
    const { from: _from, to: _to, ...next } = checked.value;
    if (!next.allTopics && next.topics.length === 0) return { error: 'Elija al menos un tema.' };
    lines.push({ from, to, next });
  }
  const same = (l: OrgChange['lines'][number]) => {
    const old = state.permissions.find((p) => p.from === l.from && p.to === l.to);
    const shape = (p: Omit<Permission, 'idTo'>) => JSON.stringify([p.blocked, p.allTopics, p.topics, p.maxPerDay, p.endsAt]);
    return old !== undefined && shape(old) === shape(l.next);
  };
  return { value: { bosses: bosses.filter((b) => (Object.hasOwn(state.bosses, b.agent) ? state.bosses[b.agent] : null) !== b.boss), lines: lines.filter((l) => !same(l)) } };
}
