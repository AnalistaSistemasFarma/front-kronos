import { createHash } from 'node:crypto';
import catalog from '../agent-access/function-catalog.json';
import { CLOSED_AREAS } from '../agent-controls/link-rules';
import source from './topics.json';
import { defaultPerDay, MAX_PER_DAY } from './view';

/** Who can ask whom, and about what. Pure rules: no database and no clock of their own. */

export interface Topic {
  id: string;
  label: string;
  function: string;
  /** Record types of SAP. The agent that answers can open only these. */
  entities?: string[];
  byCompany: boolean;
  /** Only a permission of one pair that names it, with an end, lets it pass. "All topics" never does. */
  explicit: boolean;
}

/** Topics point to functions of the shared catalog. They never add a function. */
export const TOPICS: readonly Topic[] = source.topics.map((topic) => {
  const fn = catalog.functions.find((f) => f.id === topic.function) as { by_company?: boolean } | undefined;
  return { ...topic, byCompany: Boolean(fn?.by_company), explicit: (topic as { explicit?: boolean }).explicit === true };
});
export const isExplicit = (id: string): boolean => TOPICS.some((t) => t.id === id && t.explicit);
/** Every topic at once. Only a permission for all topics can use it. */
export const ANY_TOPIC = 'any';
export const topicLabel = (id: string): string => (id === ANY_TOPIC ? 'Todos los temas' : TOPICS.find((t) => t.id === id)?.label ?? 'Tema no permitido');
export const CLOSED_TOPICS = CLOSED_AREAS;

export const MAX_QUESTION = 4000;
export const MAX_ANSWER = 12000;
export const MAX_PER_MESSAGE = 3;
export const MAX_DAYS = 366;

/** A topic and its companies. null: every company. They stay together, so a new topic never widens the companies of another one. */
export interface TopicGrant {
  topic: string;
  companies: string[] | null;
}

export interface Permission {
  /** null: every agent, also the ones that arrive later. */
  idTo: number | null;
  blocked: boolean;
  allTopics: boolean;
  topics: TopicGrant[];
  maxPerDay: number;
  /** null: no end. */
  endsAt: string | null;
}

/** Every value except 'direct' is a refusal, and it is also the stored result. */
export type Route = 'direct' | 'topic-missing' | 'company-missing' | 'blocked' | 'topic';

const live = (p: Permission | null, now: Date): p is Permission => p !== null && !p.blocked && (p.endsAt === null || new Date(p.endsAt) > now);

/** Every topic without an end: when the communication is open by default it never allows less than the default. */
export const isUnlimited = (p: Permission | null): p is Permission => p !== null && !p.blocked && p.allTopics && p.endsAt === null;

function allows(p: Permission, topic: string, company: string | null): boolean {
  if (isExplicit(topic)) return p.idTo !== null && p.endsAt !== null && p.topics.some((g) => g.topic === topic);
  if (p.allTopics) return true;
  return p.topics.some((g) => g.topic === topic && (g.companies === null || (company !== null && g.companies.includes(company))));
}

/**
 * A block wins over everything. `openByDefault`: a pair that no administrator limited may ask about every topic and company, also the explicit
 * ones. A stored row of the pair replaces the default, except a row for every topic without an end, which gives the same: a permission that
 * ended stays closed. Without the default, only the permission of an administrator opens a question. With a live permission the refusal says what is missing, the topic or the company of that topic.
 * `topic`: the topic does not exist or is never for all at once.
 */
export function routeOf(general: Permission | null, pair: Permission | null, topic: string, company: string | null, now: Date, openByDefault = false): Route {
  if (pair?.blocked || general?.blocked) return 'blocked';
  if (openByDefault && (pair === null || isUnlimited(pair))) return topic === ANY_TOPIC || TOPICS.some((t) => t.id === topic) ? 'direct' : 'topic';
  if (topic === ANY_TOPIC) return live(general, now) && general.allTopics ? 'direct' : live(pair, now) && pair.allTopics ? 'direct' : 'topic';
  const known = TOPICS.find((t) => t.id === topic);
  if (!known) return 'topic';
  if ((live(general, now) && allows(general, topic, company)) || (live(pair, now) && allows(pair, topic, company))) return 'direct';
  const open = [general, pair].filter((p): p is Permission => live(p, now));
  if (open.length === 0) return 'blocked';
  // An explicit topic has no companies. Without its own live grant the topic itself is missing.
  return !known.explicit && open.some((p) => p.topics.some((g) => g.topic === topic)) ? 'company-missing' : 'topic-missing';
}

/** Whether this agent may ask that one about something. A stored pair without topics does not count. */
export function mayAsk(permissions: Permission[], idTo: number, now: Date, openByDefault = false): boolean {
  const own = permissions.filter((p) => p.idTo === null || p.idTo === idTo);
  if (openByDefault && !own.some((p) => p.idTo === idTo)) return !own.some((p) => p.blocked);
  return !own.some((p) => p.blocked) && own.some((p) => live(p, now) && (p.allTopics || p.topics.length > 0));
}

/** What `routeOf` allows to a pair without a stored row when the communication is open by default, in the shape of a permission. */
export const defaultPermission = (idTo: number): Permission => ({
  idTo, blocked: false, allTopics: true, topics: TOPICS.filter((t) => t.explicit).map((t) => ({ topic: t.id, companies: null })), maxPerDay: defaultPerDay(true), endsAt: null,
});

/** A row for every agent can only close: it stops all the questions of its agent. Only the line between two agents opens a question. */
export const generalFor = (general: Permission | null): Permission | null => (general?.blocked ? general : null);

export interface DayLimit {
  perDay: number;
  /** All the questions of the agent, or the ones of this pair. */
  scope: 'agent' | 'pair';
}

/** Every daily limit that counts: the one of the permission that lets the question pass, and always the one of the pair. */
export function limitsOf(general: Permission | null, pair: Permission | null, topic: string, company: string | null, now: Date, openByDefault = false): DayLimit[] {
  const ofPair: DayLimit | null = live(pair, now) ? { perDay: pair.maxPerDay, scope: 'pair' } : null;
  const byGeneral = live(general, now) && (topic === ANY_TOPIC ? general.allTopics : allows(general, topic, company));
  if (byGeneral) return [{ perDay: general.maxPerDay, scope: 'agent' }, ...(ofPair ? [ofPair] : [])];
  return [ofPair ?? { perDay: defaultPerDay(openByDefault), scope: 'pair' }];
}

export interface Ask {
  to: string;
  topic: string;
  company: string | null;
  question: string;
  idConversation: number;
  idMessage: number;
  key: string;
}

const TOPIC_SHAPE = /^[a-z][a-z_]{1,39}$/;

export function validateAsk(body: Record<string, unknown> | null, companies: string[]): { value: Ask } | { error: string } {
  const to = String(body?.to ?? '').trim();
  const question = typeof body?.question === 'string' ? body.question.trim() : '';
  const topic = String(body?.topic ?? '').trim();
  const company = body?.company ? String(body.company).trim() : null;
  const key = String(body?.idempotencyKey ?? '');
  const idConversation = Number(body?.idConversation);
  const idMessage = Number(body?.idMessage);
  if (!to || to.length > 60) return { error: 'Falta el agente que responde.' };
  if (!question) return { error: 'Falta la pregunta.' };
  if (question.length > MAX_QUESTION) return { error: `La pregunta pasa de ${MAX_QUESTION} caracteres.` };
  if (!TOPIC_SHAPE.test(topic)) return { error: 'Falta el tema.' };
  if (company !== null && !companies.includes(company)) return { error: 'Esa empresa no existe.' };
  if (TOPICS.find((t) => t.id === topic)?.byCompany && company === null) return { error: 'Ese tema necesita una empresa.' };
  if (!/^[A-Za-z0-9_-]{8,64}$/.test(key)) return { error: 'Falta la clave de la solicitud.' };
  if (![idConversation, idMessage].every((n) => Number.isInteger(n) && n > 0)) return { error: 'Falta el mensaje que se atiende.' };
  return { value: { to, topic, company, question, idConversation, idMessage, key } };
}

const sha = (value: unknown) => createHash('sha256').update(JSON.stringify(value), 'utf8').digest('hex');

export const questionHash = (a: Pick<Ask, 'to' | 'topic' | 'company' | 'question'>) => sha([a.to.toLowerCase(), a.topic, a.company, a.question]);

/** The decision of a card covers exactly the questions that the operator saw. */
export const cardHash = (idCard: number, questions: Array<{ id: number; hash: string }>) =>
  sha([idCard, [...questions].sort((a, b) => a.id - b.id).map((q) => [q.id, q.hash])]);

export type Choice = 'once' | 'always' | 'no';
export const isChoice = (value: unknown): value is Choice => value === 'once' || value === 'always' || value === 'no';

/** Only an administrator opens or renews a pair. So "always" needs a live permission of the pair, and the general permission is not enough. */
export const canAlways = (pair: Permission | null, now: Date): pair is Permission => live(pair, now);

/** "Always" adds one topic for one company to a live permission. It does not change its end or its daily limit. */
export function withTopic(pair: Permission, topic: string, company: string | null): Omit<Permission, 'idTo'> {
  const old = pair.topics.find((g) => g.topic === topic);
  const companies = old?.companies === null || company === null ? null : [...new Set([...(old?.companies ?? []), company])];
  return {
    blocked: false, allTopics: pair.allTopics, topics: [...pair.topics.filter((g) => g.topic !== topic), { topic, companies }],
    maxPerDay: pair.maxPerDay, endsAt: pair.endsAt,
  };
}

export interface PermissionInput extends Omit<Permission, 'idTo'> {
  from: string;
  /** null: every agent. */
  to: string | null;
}

export function validatePermission(body: Record<string, unknown>, agents: string[], guarded: string[], companies: string[], now: Date, openByDefault = false): { value: PermissionInput } | { error: string } {
  const from = agents.find((a) => a === body.from);
  const to = body.to === null ? null : agents.find((a) => a === body.to);
  if (!from) return { error: 'Escoja el agente que pregunta.' };
  if (to === undefined) return { error: 'Escoja el agente que responde.' };
  if (from === to) return { error: 'Un agente no puede preguntarse a sí mismo.' };
  if (to !== null && guarded.includes(to.toLowerCase())) return { error: 'Ese agente no recibe preguntas de otros agentes.' };
  const blocked = body.blocked === true;
  const allTopics = body.allTopics === true;
  // The row of every agent only closes. Without the block it stays empty and opens nothing.
  if (to === null && !blocked && (allTopics || (Array.isArray(body.topics) && body.topics.length > 0))) return { error: 'Escoja un agente. No hay permisos para todos los agentes a la vez.' };
  const topics: TopicGrant[] = [];
  for (const raw of Array.isArray(body.topics) ? (body.topics as unknown[]) : []) {
    const grant = (raw ?? {}) as Record<string, unknown>;
    const topic = TOPICS.find((t) => t.id === grant.topic);
    if (!topic || topics.some((g) => g.topic === topic.id)) return { error: 'Ese tema no existe o está repetido.' };
    if (topic.explicit && to === null) return { error: `${topic.label}: ese tema se permite agente por agente.` };
    const chosen = grant.companies === null ? null : Array.isArray(grant.companies) ? [...new Set(grant.companies.map(String))] : [];
    if (topic.byCompany && chosen !== null && (chosen.length === 0 || chosen.some((c) => !companies.includes(c)))) return { error: 'Escoja una empresa válida para cada tema.' };
    topics.push({ topic: topic.id, companies: topic.byCompany ? chosen : null });
  }
  const maxPerDay = Number(body.maxPerDay ?? defaultPerDay(openByDefault));
  if (!Number.isInteger(maxPerDay) || maxPerDay < 1 || maxPerDay > MAX_PER_DAY) return { error: `El límite diario va de 1 a ${MAX_PER_DAY}.` };
  const end = body.endsAt ? new Date(String(body.endsAt)) : null;
  if (end && !(end > now && end.getTime() - now.getTime() <= MAX_DAYS * 86_400_000)) return { error: 'La fecha de vencimiento no es válida.' };
  // "All topics" does not include an explicit topic, so its own grant stays, and that grant always has an end.
  const kept = allTopics ? topics.filter((g) => isExplicit(g.topic)) : topics;
  if (!end && !blocked && kept.some((g) => isExplicit(g.topic))) return { error: 'Falta la fecha de vencimiento.' };
  return { value: { from, to, blocked, allTopics, topics: kept, maxPerDay, endsAt: end?.toISOString() ?? null } };
}

type Rules = Omit<Permission, 'idTo'> & { to?: string | null };
const rulesKey = (p: Rules, general: boolean) => (general && !p.blocked ? null : JSON.stringify([p.blocked, p.allTopics, p.topics?.map?.((g) => [g?.topic, g?.companies]), p.maxPerDay, p.endsAt]));

/**
 * Whether the stored permission is still the one that the person had on the screen. null: there was no permission. The row of every agent
 * without a block opens nothing, so it counts as no permission. A request that does not say what the person saw never matches.
 */
export function isSamePermission(stored: Permission | null, seen: unknown): boolean {
  if (seen === undefined || (seen !== null && typeof seen !== 'object')) return false;
  const before = seen as Rules | null;
  return (stored && rulesKey(stored, stored.idTo === null)) === (before && rulesKey(before, before.to === null));
}
