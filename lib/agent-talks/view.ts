import type { TopicGrant } from './rules';

/** What the administration screen shows and sends. No React and no node modules: the browser loads this file. */

export interface TalkAgent { code: string; name: string; avatarUrl: string | null; avatarVersion: number | null; canReceive: boolean }
/** `explicit`: only the permission of one pair that names it opens it. "All topics" does not. */
export interface TalkTopic { id: string; label: string; byCompany: boolean; explicit?: boolean }
export interface TalkPermission {
  from: string; fromName: string;
  /** null: every agent. It only blocks. */
  to: string | null; toName: string | null;
  blocked: boolean; allTopics: boolean; topics: TopicGrant[]; maxPerDay: number; endsAt: string | null;
  changedBy: string; changedAt: string; lastUse: string | null; today: number;
}
interface ExchangeBase { id: number; from: string; fromName: string; to: string; toName: string; person: string | null; topic: string | null; topicLabel: string; company: string | null; status: string; result: string | null; at: string; /** Only for a reader of texts, and only while the text exists. */ excerpt?: { text: string; answer: string | null } }
export interface TalkQuestion extends ExchangeBase { route: string | null; seconds: number | null; decision: string | null; decidedBy: string | null; decidedAt: string | null }
export interface TalkReport extends ExchangeBase { urgent: boolean; told: number; toldAt: string | null; seenAt: string | null }
export type Exchange = ({ kind: 'question' } & TalkQuestion) | ({ kind: 'report' } & TalkReport);
export interface TalksData { agents: TalkAgent[]; topics: TalkTopic[]; companies: string[]; permissions: TalkPermission[]; questions: TalkQuestion[]; reports: TalkReport[]; canReadTexts: boolean; canEdit: boolean; timeoutSeconds: number; /** A pair without a permission is open. */ openByDefault?: boolean }

export const PAGE = 50;
export const DEFAULT_PER_DAY = 20;
export const MAX_PER_DAY = 1000;
/** The daily limit of a pair without a limit of its own. When the communication is open by default, a low limit would stop normal work. */
export const defaultPerDay = (openByDefault = false): number => (openByDefault ? MAX_PER_DAY : DEFAULT_PER_DAY);
const DAY = 86_400_000;
const ZONE = 'America/Bogota';

const plain = (text: string) => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
/** Every word of the search is in some of the texts. Accents and capitals do not count. */
export function matches(search: string, ...texts: Array<string | null | undefined>): boolean {
  const all = plain(texts.filter(Boolean).join(' '));
  return plain(search).split(/\s+/).every((word) => all.includes(word));
}

const dayKey = (d: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: ZONE, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
export const clock = (iso: string) => new Intl.DateTimeFormat('es-CO', { timeZone: ZONE, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(iso));
const monthDay = (iso: string, month: 'short' | 'long') => {
  const parts = new Intl.DateTimeFormat('es-CO', { timeZone: ZONE, day: 'numeric', month }).formatToParts(new Date(iso));
  const of = (type: string) => parts.find((p) => p.type === type)?.value.replace('.', '') ?? '';
  return month === 'long' ? `${of('day')} de ${of('month')}` : `${of('day')} ${of('month')}`;
};
const daysAgo = (iso: string, now: Date) => Math.round((Date.parse(dayKey(now)) - Date.parse(dayKey(new Date(iso)))) / DAY);

/** A past moment: today and yesterday with the hour, older ones with the day. */
export function moment(iso: string, now: Date): string {
  const days = daysAgo(iso, now);
  if (days === 0) return `hoy, ${clock(iso)}`;
  if (days === 1) return `ayer, ${clock(iso)}`;
  return monthDay(iso, 'short');
}
export function deadline(iso: string, now: Date): string {
  const days = daysAgo(iso, now);
  return `${days === 0 ? 'hoy' : days === -1 ? 'mañana' : `el ${monthDay(iso, 'long')}`} a las ${clock(iso)}`;
}
export const fullMoment = (iso: string) => `${monthDay(iso, 'long')}, ${clock(iso)}`;
export function dayTitle(iso: string, now: Date): string {
  const days = daysAgo(iso, now);
  return days === 0 ? 'Hoy' : days === 1 ? 'Ayer' : monthDay(iso, 'long');
}
export const dateLabel = (iso: string) => new Intl.DateTimeFormat('es-CO', { timeZone: ZONE, day: 'numeric', month: 'long', year: 'numeric' }).format(new Date(iso));
export function duration(seconds: number): string {
  if (seconds < 60) return `${seconds} s`;
  const rest = seconds % 60;
  return `${Math.floor(seconds / 60)} min${rest ? ` ${rest} s` : ''}`;
}

// ── Permissions ────────────────────────────────────────────────────────────

export const keyOf = (p: Pick<TalkPermission, 'from' | 'to'>) => `${p.from}>${p.to ?? '*'}`;
export const expired = (p: TalkPermission, now: Date) => p.endsAt !== null && new Date(p.endsAt) <= now;
export const active = (p: TalkPermission, now: Date) => !p.blocked && !expired(p, now);

export interface Note { text: string; tone?: 'late' | 'risk' }
/** The topics that "all topics" does not include and that this permission opens now. */
export const explicitOf = (p: TalkPermission, catalog: TalkTopic[], now: Date): TalkTopic[] =>
  p.endsAt === null || !active(p, now) ? [] : catalog.filter((t) => t.explicit && p.topics.some((g) => g.topic === t.id));

/** Every topic without an end: when a pair without a permission is open, this one allows the same. */
export const isWide = (p: Pick<TalkPermission, 'blocked' | 'allTopics' | 'endsAt'>) => !p.blocked && p.allTopics && p.endsAt === null;

export function permissionNotes(p: TalkPermission, now: Date, catalog: TalkTopic[] = [], openByDefault = false): Note[] {
  if (p.blocked) return [{ text: 'Bloqueado', tone: 'late' }];
  if (expired(p, now)) return [{ text: 'Vencido', tone: 'late' }];
  const use = p.lastUse ? `Último uso ${moment(p.lastUse, now)}` : 'Sin usar';
  if (openByDefault && p.to !== null && isWide(p) && p.maxPerDay === defaultPerDay(true)) return [{ text: `Abierto por defecto. ${use}` }];
  const left = p.endsAt === null ? null : -daysAgo(p.endsAt, now);
  if (left !== null && left <= 7) return [{ text: left === 0 ? 'Vence hoy.' : left === 1 ? 'Vence mañana.' : `Vence en ${left} días.`, tone: 'risk' }];
  const topics = p.allTopics ? `Todos los temas${explicitOf(p, catalog, now).map((t) => `, y ${t.label.toLowerCase()}`).join('')}.` : p.topics.length === 0 ? 'Ningún tema.' : p.topics.length === 1 ? '1 tema.' : `${p.topics.length} temas.`;
  return [{ text: `${topics} ${use}` }];
}

export type GroupBy = 'asks' | 'answers';
export interface PermissionGroup { key: string; title: string; count: string; rows: TalkPermission[] }

export function permissionGroups(data: TalksData, by: GroupBy, search: string, now: Date): PermissionGroup[] {
  const groups = new Map<string, { title: string; rows: TalkPermission[] }>();
  for (const p of data.permissions) {
    if (!matches(search, p.fromName, p.toName ?? 'Todos los agentes')) continue;
    const [key, title] = by === 'asks' ? [p.from, `${p.fromName} pregunta a`] : p.to === null ? ['*', 'Todos responden a'] : [p.to, `${p.toName} responde a`];
    const group = groups.get(key) ?? { title, rows: [] };
    group.rows.push(p);
    groups.set(key, group);
  }
  return [...groups].map(([key, { title, rows }]) => {
    rows.sort((a, b) => Number(b.to === null) - Number(a.to === null));
    return { key, title, rows, count: countOf(rows, now) };
  });
}

function countOf(rows: TalkPermission[], now: Date): string {
  const on = rows.filter((p) => active(p, now)).length;
  return on === rows.length ? String(rows.length) : `${on} de ${rows.length} activos`;
}

/** Agents with nothing of their own to show in this grouping. */
export function agentsWithout(data: TalksData, by: GroupBy, search: string): TalkAgent[] {
  const used = new Set(data.permissions.map((p) => (by === 'asks' ? p.from : p.to)));
  return data.agents.filter((a) => !used.has(a.code) && matches(search, a.name));
}

/** The step that opens a permission for this agent, or the reason why nobody can ask it. */
export const withoutNote = (agent: TalkAgent, by: GroupBy, canEdit: boolean, openByDefault = false): string =>
  by === 'answers' && !agent.canReceive ? 'Protegido. Nadie puede preguntarle' : openByDefault ? 'Abierto por defecto' : canEdit ? 'Agregar permiso' : 'Sin permisos';

const sameCompanies = (a: string[] | null, b: string[] | null) => a === b || (a !== null && b !== null && a.length === b.length && a.every((c) => b.includes(c)));

/** Companies that all the company topics share. undefined: there is no such topic, or they are different. */
export function sharedCompanies(topics: TopicGrant[], catalog: TalkTopic[]): string[] | null | undefined {
  const lists = topics.filter((g) => catalog.find((t) => t.id === g.topic)?.byCompany).map((g) => g.companies);
  if (lists.length === 0 || lists.some((l) => !sameCompanies(l, lists[0]))) return undefined;
  return lists[0];
}

export function companiesText(p: Pick<TalkPermission, 'topics' | 'allTopics'>, catalog: TalkTopic[], label: (code: string) => string): string | null {
  if (p.allTopics) return 'Todas';
  if (!p.topics.some((g) => catalog.find((t) => t.id === g.topic)?.byCompany)) return null;
  const shared = sharedCompanies(p.topics, catalog);
  return shared === undefined ? 'Cambia según el tema' : shared === null ? 'Todas' : shared.map(label).join(', ');
}

/**
 * The grants with one topic more or less. Null: the topic needs a company and this permission does not say which one, so the
 * person must choose it in the form. A switch must not give more companies than the person sees.
 */
export function toggleTopic(topics: TopicGrant[], topic: TalkTopic, catalog: TalkTopic[]): TopicGrant[] | null {
  if (topics.some((g) => g.topic === topic.id)) return topics.filter((g) => g.topic !== topic.id);
  if (!topic.byCompany) return [...topics, { topic: topic.id, companies: null }];
  const shared = sharedCompanies(topics, catalog);
  return shared === undefined ? null : [...topics, { topic: topic.id, companies: shared }];
}

export type PermissionChange = Pick<TalkPermission, 'from' | 'to' | 'blocked' | 'allTopics' | 'topics' | 'maxPerDay' | 'endsAt'>;
export const changeOf = (p: PermissionChange): PermissionChange => ({ from: p.from, to: p.to, blocked: p.blocked, allTopics: p.allTopics, topics: p.topics, maxPerDay: p.maxPerDay, endsAt: p.endsAt });

/** Only when everything is open by default: gives a pair the same as the default, without a limit of its own. The row stays, so the history keeps the change. */
export const defaultChange = ({ from, to }: Pick<TalkPermission, 'from' | 'to'>): PermissionChange => ({ from, to, blocked: false, allTopics: true, topics: [], maxPerDay: defaultPerDay(true), endsAt: null });

/**
 * Null: the person must complete it in the form, because it ended or because nothing would be open.
 * Unblocking does not open again a topic that needs its own permission: the person turns it on. When everything is open by default, it gives that back.
 */
export function flipped(p: TalkPermission, now: Date, catalog: TalkTopic[] = [], openByDefault = false): PermissionChange | null {
  if (openByDefault && p.blocked && p.to !== null) return defaultChange(p);
  if (active(p, now)) return { ...changeOf(p), blocked: true };
  const topics = p.topics.filter((g) => !catalog.some((t) => t.explicit && t.id === g.topic));
  // The block of every agent goes away and opens nothing: each pair keeps its own permission.
  if (p.to === null) return { ...changeOf(p), blocked: false, allTopics: false, topics: [], endsAt: null };
  if (expired(p, now) || (!p.allTopics && topics.length === 0)) return null;
  return { ...changeOf(p), topics, blocked: false };
}

// ── Form ───────────────────────────────────────────────────────────────────

/** 'all', the code of a company, 'keep' (what each topic has today) or '' (not chosen). */
export interface PermissionForm { from: string; to: string; allTopics: boolean; topics: string[]; company: string; perDay: string; until: string }
/**
 * The topics that the form shows. "All topics" does not include the ones that need their own permission, except without an end date when
 * everything is open by default: the server answers them too, so a switch that is off would not be true.
 */
export function formTopics(form: PermissionForm, catalog: TalkTopic[], openByDefault = false): TalkTopic[] {
  if (!form.allTopics) return catalog;
  return catalog.filter((t) => t.explicit && (!openByDefault || form.until !== '' || form.topics.includes(t.id)));
}
export type FormErrors = Partial<Record<keyof PermissionForm, string>>;

export const dateField = (d: Date) => dayKey(d);
export const lastDate = (now: Date) => dayKey(new Date(now.getTime() + 365 * DAY));
export const endOfDay = (date: string) => new Date(`${date}T23:59:59-05:00`).toISOString();

export function formOf(p: TalkPermission | null, catalog: TalkTopic[], now: Date, from = '', openByDefault = false): PermissionForm {
  if (!p) return { from, to: '', allTopics: true, topics: [], company: '', perDay: String(defaultPerDay(openByDefault)), until: '' };
  const shared = sharedCompanies(p.topics, catalog);
  const withCompany = p.topics.some((g) => catalog.find((t) => t.id === g.topic)?.byCompany);
  return {
    from: p.from, to: p.to ?? '', allTopics: p.allTopics, topics: p.topics.map((g) => g.topic), perDay: String(p.maxPerDay),
    company: !withCompany ? '' : shared === null ? 'all' : shared?.length === 1 ? shared[0] : 'keep',
    until: p.endsAt && !expired(p, now) ? dayKey(new Date(p.endsAt)) : '',
  };
}

export function readForm(form: PermissionForm, edited: TalkPermission | null, data: TalksData, now: Date): { change: PermissionChange } | { errors: FormErrors } {
  const errors: FormErrors = {};
  if (!form.from) errors.from = 'Elija el agente que pregunta.';
  if (!form.to) errors.to = 'Elija el agente que responde.';
  else if (form.from === form.to) errors.to = 'Elija dos agentes distintos.';
  else if (!edited && data.permissions.some((p) => p.from === form.from && p.to === form.to)) errors.to = 'Ese permiso ya existe. Cámbielo en la lista.';
  const topicOf = (id: string) => data.topics.find((t) => t.id === id);
  // "All topics" already has the others; only the ones that need their own permission stay.
  const chosen = form.allTopics ? form.topics.filter((id) => topicOf(id)?.explicit) : form.topics;
  if (!form.allTopics && chosen.length === 0) errors.topics = 'Encienda al menos un tema.';
  const shared = edited ? sharedCompanies(edited.topics, data.topics) : undefined;
  const topics: TopicGrant[] = [];
  for (const id of chosen) {
    if (!topicOf(id)?.byCompany) topics.push({ topic: id, companies: null });
    else if (form.company === 'all') topics.push({ topic: id, companies: null });
    else if (form.company && form.company !== 'keep') topics.push({ topic: id, companies: [form.company] });
    else {
      const before = form.company === 'keep' ? edited?.topics.find((g) => g.topic === id)?.companies ?? shared : undefined;
      if (before === undefined) errors.company = form.company === 'keep' ? 'Elija una empresa para los temas nuevos.' : 'Elija la empresa.';
      else topics.push({ topic: id, companies: before });
    }
  }
  const perDay = Number(form.perDay);
  if (!Number.isInteger(perDay) || perDay < 1 || perDay > MAX_PER_DAY) errors.perDay = 'Escriba un número entre 1 y 1.000.';
  const dated = chosen.map(topicOf).find((t) => t?.explicit);
  if (form.until ? form.until < dayKey(now) || form.until > lastDate(now) : dated) errors.until = form.until ? 'Elija una fecha válida. Máximo un año.' : `${dated!.label} necesita una fecha. Máximo un año.`;
  if (Object.keys(errors).length) return { errors };
  return { change: { from: form.from, to: form.to, blocked: false, allTopics: form.allTopics, topics, maxPerDay: perDay, endsAt: form.until ? endOfDay(form.until) : null } };
}

// ── Conversations ──────────────────────────────────────────────────────────

export type ResultFilter = 'all' | 'waiting' | 'answered' | 'refused' | 'no-connection' | 'expired';
export type KindFilter = 'all' | 'question' | 'report';
export const RESULTS: ReadonlyArray<{ value: ResultFilter; label: string }> = [
  { value: 'all', label: 'Todas' }, { value: 'waiting', label: 'Esperando autorización' }, { value: 'answered', label: 'Respondidas' }, { value: 'refused', label: 'Rechazadas' }, { value: 'no-connection', label: 'Sin conexión' }, { value: 'expired', label: 'Vencidas' },
];
export const KINDS: ReadonlyArray<{ value: KindFilter; label: string }> = [{ value: 'all', label: 'Preguntas y reportes' }, { value: 'question', label: 'Solo preguntas' }, { value: 'report', label: 'Solo reportes' }];

export const exchangeKey = (e: Exchange) => `${e.kind}-${e.id}`;
export const exchangeTitle = (e: Exchange) => `${e.fromName} ${e.kind === 'report' ? 'reportó' : 'preguntó'} a ${e.toName}`;

/** Two lists in one, newest first. Nothing older than the end of a list that has more pages: there could be a gap. */
export function timeline(questions: TalkQuestion[], reports: TalkReport[], more: { questions: boolean; reports: boolean }): Exchange[] {
  const ends = [more.questions ? questions.at(-1)?.at : null, more.reports ? reports.at(-1)?.at : null].filter((x): x is string => Boolean(x));
  const from = ends.sort().at(-1) ?? '';
  return [...questions.map((q) => ({ kind: 'question' as const, ...q })), ...reports.map((r) => ({ kind: 'report' as const, ...r }))].filter((e) => e.at >= from).sort((a, b) => b.at.localeCompare(a.at));
}

export function addPage<T extends { id: number }>(old: T[], page: T[]): T[] {
  const known = new Set(old.map((x) => x.id));
  return [...old, ...page.filter((x) => !known.has(x.id))];
}

/** The permission was fine: the agent has no tool or data for that topic, or not for that company. */
const isUnconnected = (e: Exchange) => e.result === 'no-connection' || e.result === 'no-company-connection';

function resultOf(e: Exchange): ResultFilter | 'open' {
  if (isUnconnected(e)) return 'no-connection';
  if (e.status === 'refused' || e.status === 'failed') return 'refused';
  if (e.kind === 'report') return 'all';
  return e.status === 'waiting' || e.status === 'answered' || e.status === 'expired' ? e.status : 'open';
}

export function exchangeGroups(all: Exchange[], filter: { search: string; result: ResultFilter; kind: KindFilter; pair: { from: string; to: string | null } | null }, now: Date): Array<{ title: string; items: Exchange[] }> {
  const groups: Array<{ title: string; items: Exchange[] }> = [];
  for (const e of all) {
    if (filter.kind !== 'all' && e.kind !== filter.kind) continue;
    if (filter.result !== 'all' && resultOf(e) !== filter.result) continue;
    if (filter.pair && (e.from !== filter.pair.from || (filter.pair.to !== null && e.to !== filter.pair.to))) continue;
    if (!matches(filter.search, e.fromName, e.toName, e.person, e.topicLabel)) continue;
    const title = dayTitle(e.at, now);
    if (groups.at(-1)?.title !== title) groups.push({ title, items: [] });
    groups.at(-1)!.items.push(e);
  }
  return groups;
}

function stateNotes(e: Exchange): Note[] {
  const notes: Note[] = [];
  if (e.kind === 'report') {
    notes.push({ text: 'Reporte.' });
    if (e.urgent) notes.push({ text: 'Urgente.', tone: 'late' });
  }
  if (e.result === 'topic') return [...notes, { text: 'Tema no permitido.', tone: 'late' }];
  if (isUnconnected(e)) return [...notes, { text: 'Sin conexión.', tone: 'late' }];
  if (e.status === 'refused') notes.push({ text: e.kind === 'report' ? 'Rechazado.' : 'Rechazada.', tone: 'late' });
  if (e.status === 'failed') notes.push({ text: 'Sin respuesta.', tone: 'late' });
  if (e.status === 'expired') notes.push({ text: 'Vencida.', tone: 'late' });
  if (e.status === 'waiting') notes.push({ text: 'Esperando autorización.', tone: 'risk' });
  if (e.status === 'pending' || e.status === 'claimed' || e.status === 'working') notes.push({ text: 'En curso.' });
  return notes;
}
export const exchangeNotes = (e: Exchange): Note[] => (e.result === 'topic' ? stateNotes(e) : [...stateNotes(e), { text: e.topicLabel }]);

/** What a row of the list says. With a text, the text goes first and `about` says who and what. Without it, `about` is null. */
export function exchangeRow(e: Exchange, label: (code: string) => string): { title: string; notes: Note[]; about: string | null } {
  if (!e.excerpt) return { title: exchangeTitle(e), notes: exchangeNotes(e), about: null };
  return {
    title: e.excerpt.text, notes: e.excerpt.answer ? [{ text: e.excerpt.answer }] : stateNotes(e),
    about: [`${e.fromName} → ${e.toName}`, e.topicLabel, e.company && label(e.company)].filter(Boolean).join('. '),
  };
}

const waitText = (seconds: number) => {
  const minutes = seconds / 60;
  return Number.isInteger(minutes) ? `${minutes} ${minutes === 1 ? 'minuto' : 'minutos'}` : `${seconds} segundos`;
};

/** Why there is no answer. Null: the exchange ended well. */
export function exchangeReason(e: Exchange, timeoutSeconds: number): string | null {
  if (e.kind === 'report') {
    if (e.result === 'personal-data') return 'Contiene datos personales protegidos. El reporte no se entregó y su texto no se guardó.';
    if (e.result === 'person') return 'Esa persona no está autorizada para reportar a este agente.';
    return e.status === 'refused' ? 'El reporte no se entregó.' : null;
  }
  const reasons: Record<string, string> = {
    'personal-data': 'Pide datos personales protegidos. Nadie puede autorizar esta respuesta.',
    person: 'La persona no tiene acceso a los dos agentes o a esa empresa.',
    blocked: `${e.fromName} no puede preguntar a ${e.toName}. Nadie recibió una solicitud.`,
    topic: 'El tema no está en la lista de temas permitidos.',
    'topic-missing': `${e.fromName} no tiene permiso para preguntar a ${e.toName} sobre ese tema.`,
    'company-missing': `${e.fromName} no tiene permiso para preguntar a ${e.toName} sobre ese tema en esa empresa.`,
    'no-connection': 'No tiene conexión a ese tema.',
    'no-company-connection': 'No tiene conexión a ese tema en esa empresa.',
    'no-operator': `${e.toName} no tiene un responsable que pueda autorizar.`,
    'operator-no': `El responsable de ${e.toName} decidió no compartir.`,
    // The agent that answers reports it. A question over the limit of the asker is never stored.
    limit: `${e.toName} llegó a su límite de hoy.`,
    stopped: `${e.toName} está apagado. La pregunta no se contestó.`,
    error: `${e.toName} no pudo terminar la respuesta.`,
    'card-expired': `El responsable de ${e.toName} no decidió a tiempo. La pregunta se cerró sin respuesta.`,
    'not-connected': `${e.toName} todavía no está conectado a esta función.`,
    timeout: `${e.toName} no respondió ${e.route === 'card' ? 'a tiempo' : `en ${waitText(timeoutSeconds)}`}. La pregunta ya no se entregará.`,
  };
  if (e.result && reasons[e.result]) return reasons[e.result];
  if (e.status === 'waiting') return `El responsable de ${e.toName} todavía no decide.`;
  if (e.status === 'expired') return 'La pregunta venció sin respuesta.';
  return e.status === 'failed' || e.status === 'refused' ? 'La pregunta no tuvo respuesta.' : null;
}

const CHOICES: Record<string, string> = { once: 'Responder esta vez', always: 'Permitir siempre este tema', no: 'No compartir' };
/** The person who decided. */
export function authorizedBy(q: TalkQuestion): string | null {
  if (q.decision && CHOICES[q.decision]) return [q.decidedBy, CHOICES[q.decision], q.decidedAt && fullMoment(q.decidedAt)].filter(Boolean).join('. ');
  return null;
}

/**
 * Why this agent could answer: a label and its text. Nobody authorizes an answer that is open by default, so it does not name anyone.
 * The stored permissions are never deleted: a pair without one had what is open by default. One that changed later does not say what it had then.
 */
export function allowedBy(q: TalkQuestion, permissions: TalkPermission[], openByDefault = false): [string, string] | null {
  const person = authorizedBy(q);
  if (person) return ['Autorizó', person];
  if (q.route !== 'direct') return null;
  const stored = permissions.find((p) => p.from === q.from && p.to === q.to);
  const same = !stored || (isWide(stored) && stored.maxPerDay === defaultPerDay(true));
  if (stored ? stored.changedAt > q.at : !openByDefault) return ['Permiso', 'Un permiso de esta página o la regla abierta por defecto'];
  return ['Permiso', openByDefault && same ? 'Abierto por defecto' : 'Un permiso de esta página'];
}

/** The first notice counts. Its hour alone is enough on the same day. */
export function toldText(r: Pick<TalkReport, 'told' | 'toldAt' | 'seenAt' | 'at'>, now: Date): string {
  if (r.told === 0) return 'Todavía sin avisar al operador.';
  const who = r.told === 1 ? 'Avisado al operador' : `Avisado a ${r.told} operadores`;
  const hour = (iso: string) => (dayKey(new Date(iso)) === dayKey(new Date(r.at)) ? clock(iso) : moment(iso, now));
  return `${who}${r.toldAt === null ? '' : `, ${hour(r.toldAt)}`}.${r.seenAt === null ? '' : ` Visto, ${hour(r.seenAt)}.`}`;
}

// ── Card of the operator ───────────────────────────────────────────────────

export interface TalkCardDto { id: number; from: string; fromName: string; to: string; toName: string; topic: string; topicLabel: string; company: string | null; expiresAt: string; questions: Array<{ id: number; text: string | null; person: string | null; at: string }>; canAlways: boolean; hash: string }
export type CardChoice = 'once' | 'always' | 'no';
export const cardResult: Record<CardChoice, string> = { once: 'Usted autorizó esta respuesta', always: 'Usted permitió este tema siempre', no: 'Usted no compartió la información' };
export const cardsFor = (cards: TalkCardDto[] | undefined, agent: string) => (cards ?? []).filter((c) => c.to.toLowerCase() === agent.toLowerCase());
