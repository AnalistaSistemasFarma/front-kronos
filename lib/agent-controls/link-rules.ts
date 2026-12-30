/** Links between agents: types and form rules, without a database. Both agents check every request again. */

/** Areas that never answer another agent, whatever a link says. The runtime has the same list. */
export const CLOSED_AREAS = ['mail', 'calendar', 'transcripts', 'recordings', 'teams', 'attendance', 'memory', 'shared', 'messages', 'tasks', 'links'];
export const LINK_MAX_DAYS = 366;
export const LINK_MAX_PER_DAY = 1000;
export const LINK_STEPS = 15;

export type LinkMode = 'query' | 'action';

export interface AgentLink {
  id: number;
  from: string;
  fromName: string;
  to: string;
  toName: string;
  areas: string[];
  companies: string[];
  mode: LinkMode;
  maxPerDay: number;
  reason: string;
  endsAt: string;
  createdBy: string;
  /** Of the last 30 days. */
  answered: number;
  refused: number;
}

/** An agent that can receive questions: what an administrator can choose. */
export interface LinkTarget {
  code: string;
  name: string;
  areas: Array<{ id: string; label: string }>;
  companies: string[];
}

export interface LinkState {
  links: AgentLink[];
  targets: LinkTarget[];
}

export interface LinkInput {
  to: string;
  areas: string[];
  companies: string[];
  mode: LinkMode;
  maxPerDay: number;
  reason: string;
  endsAt: string;
}

const texts = (v: unknown): string[] => (Array.isArray(v) ? [...new Set(v.filter((x): x is string => typeof x === 'string' && x.length > 0 && x.length <= 60))] : []);

export function validateLink(from: string, targets: LinkTarget[], body: Record<string, unknown>, now = new Date()): { value: LinkInput } | { error: string } {
  const target = targets.find((t) => t.code === body.to);
  if (!target || target.code === from) return { error: 'Escoja a qué agente puede preguntarle.' };
  const areas = texts(body.areas);
  if (!areas.length || !areas.every((a) => target.areas.some((x) => x.id === a) && !CLOSED_AREAS.includes(a))) return { error: 'Escoja al menos un área que ese agente pueda responder.' };
  const companies = texts(body.companies);
  if (!companies.every((c) => target.companies.includes(c))) return { error: 'Alguna empresa no está en ese agente.' };
  if (body.mode !== 'query' && body.mode !== 'action') return { error: 'Escoja si solo consulta o también pide acciones.' };
  const maxPerDay = Number(body.maxPerDay);
  if (!Number.isInteger(maxPerDay) || maxPerDay < 1 || maxPerDay > LINK_MAX_PER_DAY) return { error: `El límite diario va de 1 a ${LINK_MAX_PER_DAY}.` };
  const reason = typeof body.reason === 'string' ? body.reason.replace(/\s+/g, ' ').trim().slice(0, 300) : '';
  if (!reason) return { error: 'Escriba el motivo.' };
  const ends = typeof body.endsAt === 'string' ? new Date(body.endsAt) : new Date(NaN);
  const days = (ends.getTime() - now.getTime()) / 86_400_000;
  if (!(days > 0) || days > LINK_MAX_DAYS) return { error: 'La fecha final debe ser posterior a hoy y máximo a un año.' };
  return { value: { to: target.code, areas, companies, mode: body.mode, maxPerDay, reason, endsAt: ends.toISOString() } };
}
