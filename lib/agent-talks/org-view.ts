import { companyLabel } from '../agent-controls/wording';
import type { TopicGrant } from './rules';
import { dateField, dateLabel, defaultPerDay, endOfDay, lastDate, type TalkTopic } from './view';

/**
 * What the organization chart shows and changes. No React and no node modules: the browser and the server load this file.
 * The hierarchy only says who reports to whom. Only a line lets one agent ask another one.
 */

export interface OrgAgent {
  code: string; name: string; avatarUrl: string | null; avatarVersion: number | null;
  area: string | null; operator: string | null; connected: boolean;
  /** false: nobody can ask it, so no line arrives here. */
  canReceive: boolean;
  /** Its general block closes every line that leaves from it. */
  blocked: boolean;
  /** The registered names, the main company first. It is information only: it never gives or limits a permission. */
  companies: string[];
  allCompanies: boolean;
}
export interface OrgLine { from: string; to: string; allTopics: boolean; topics: TopicGrant[]; /** null: a new line, with the limit that it had before or the usual one. */ maxPerDay: number | null; endsAt: string | null }
export interface OrgDraft {
  bosses: Record<string, string>; lines: OrgLine[];
  /** Only when the communication is open by default: for each agent, the ones that it may ask without a stored row. The chart never draws a line for them. */
  defaults?: Record<string, string[]>;
}
export interface OrgHistory { at: string; by: string; text: string }
/** One direction of a pair. */
export interface OrgPair { from: string; to: string }
export interface OrgData extends OrgDraft { agents: OrgAgent[]; /** The directions that a person closed. A line that opens one of them needs its own confirmation. */ blocked: OrgPair[]; topics: TalkTopic[]; history: OrgHistory[]; version: string; canEdit: boolean }
export type Direction = 'both' | 'ab' | 'ba' | 'none';
/** What the server gets: only what changed. */
export interface OrgSave { bosses: Array<{ agent: string; boss: string | null }>; lines: Array<OrgLine & { open: boolean; /** The person confirmed that this line removes a block. */ unblock?: true }>; version: string }

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
export const lineOf = (d: OrgDraft, from: string, to: string) => d.lines.find((l) => l.from === from && l.to === to);
/** Open by default: no administrator limited or closed this direction. */
export const isDefault = (d: OrgDraft, from: string, to: string) => d.defaults !== undefined && Object.hasOwn(d.defaults, from) && d.defaults[from].includes(to);
export const isOpen = (d: OrgDraft, from: string, to: string) => lineOf(d, from, to) !== undefined || isDefault(d, from, to);
export const defaultsFrom = (d: OrgDraft, code: string) => (d.defaults && Object.hasOwn(d.defaults, code) ? d.defaults[code] : []);
export const defaultsTo = (d: OrgDraft, code: string) => Object.keys(d.defaults ?? {}).filter((from) => isDefault(d, from, code));
function setDefault(d: OrgDraft, from: string, to: string, on: boolean): OrgDraft {
  if (isDefault(d, from, to) === on) return d;
  const others = defaultsFrom(d, from).filter((c) => c !== to);
  return { ...d, defaults: { ...d.defaults, [from]: on ? [...others, to].sort() : others } };
}
/** What a direction without a stored row allows, in the shape of a line: also the explicit topics. */
export const defaultLine = (from: string, to: string, catalog: TalkTopic[]): OrgLine =>
  ({ from, to, allTopics: true, topics: catalog.filter((t) => t.explicit).map((t) => ({ topic: t.id, companies: null })), maxPerDay: null, endsAt: null });
const between = (a: string, b: string) => (l: OrgLine) => (l.from === a && l.to === b) || (l.from === b && l.to === a);

export const bossOf = (d: OrgDraft, code: string): string | null => (Object.hasOwn(d.bosses, code) ? d.bosses[code] : null);
export const teamOf = (d: OrgDraft, codes: string[], code: string) => codes.filter((c) => bossOf(d, c) === code);
/** Whether `code` is `top` or works under it. It also ends with a broken hierarchy. */
export function isUnder(d: OrgDraft, code: string, top: string): boolean {
  const seen = new Set<string>();
  for (let at: string | null = code; at && !seen.has(at); at = bossOf(d, at)) {
    if (at === top) return true;
    seen.add(at);
  }
  return false;
}
export const areKin = (d: OrgDraft, a: string, b: string) => bossOf(d, a) === b || bossOf(d, b) === a;
/** One key for the two directions: the boss goes first, otherwise the order of the alphabet. */
export const lineKey = (d: OrgDraft, a: string, b: string) => (bossOf(d, b) === a ? `${a}|${b}` : bossOf(d, a) === b ? `${b}|${a}` : [a, b].sort().join('|'));
export const linesOf = (d: OrgDraft, code: string) => [...new Set(d.lines.filter((l) => l.from === code || l.to === code).map((l) => lineKey(d, l.from, l.to)))];

export function directionOf(d: OrgDraft, a: string, b: string): Direction {
  const [out, back] = [isOpen(d, a, b), isOpen(d, b, a)];
  return out && back ? 'both' : out ? 'ab' : back ? 'ba' : 'none';
}

/** The directions that work today: a general block stops what leaves from an agent, and some agents get no questions. */
export function liveDirection(agents: OrgAgent[], d: OrgDraft, a: string, b: string): Direction {
  const works = (from: string, to: string) => isOpen(d, from, to) && !agents.find((x) => x.code === from)?.blocked && agents.find((x) => x.code === to)?.canReceive !== false;
  const [out, back] = [works(a, b), works(b, a)];
  return out && back ? 'both' : out ? 'ab' : back ? 'ba' : 'none';
}
/** The other agents with an open direction. Each one counts once, and a boss counts only with an open direction. */
export const partnersOf = (agents: OrgAgent[], d: OrgDraft, code: string) =>
  agents.map((a) => a.code).filter((c) => c !== code && liveDirection(agents, d, code, c) !== 'none');

const NEW_LINE = { allTopics: true, topics: [], maxPerDay: null, endsAt: null };

const explicit = (catalog: TalkTopic[], id: string) => catalog.some((t) => t.id === id && t.explicit);

/**
 * A direction that opens copies the topics and the end of the other direction. A line that was there keeps everything that it had.
 * When everything is open by default, a direction without a saved line goes back to that, also a blocked one. An explicit topic is for one direction only, so it is never copied. A copy without topics stays empty until the person chooses one.
 */
export function withDirection(d: OrgDraft, a: string, b: string, next: Direction, catalog: TalkTopic[], saved?: OrgDraft): OrgDraft {
  const old = d.lines.find(between(a, b));
  const copy = old && { ...old, topics: old.topics.filter((g) => !explicit(catalog, g.topic)), maxPerDay: null };
  const open = (from: string, to: string): OrgLine => lineOf(d, from, to) ?? (saved && lineOf(saved, from, to)) ?? { ...(copy ?? NEW_LINE), from, to };
  let result = d;
  const lines: OrgLine[] = [];
  for (const [from, to, on] of [[a, b, next === 'ab' || next === 'both'], [b, a, next === 'ba' || next === 'both']] as const) {
    const free = on && !lineOf(d, from, to) && (isDefault(d, from, to) || (saved?.defaults !== undefined && !lineOf(saved, from, to)));
    result = setDefault(result, from, to, free);
    if (on && !free) lines.push(open(from, to));
  }
  return { ...result, lines: [...d.lines.filter((l) => !between(a, b)(l)), ...lines] };
}

/** Opens one direction and keeps the other one as it is. */
export const withLine = (d: OrgDraft, from: string, to: string, catalog: TalkTopic[], saved?: OrgDraft) => withDirection(d, from, to, isOpen(d, to, from) ? 'both' : 'ab', catalog, saved);

/** Leaves one direction as the default, without a limit of its own. */
export const withDefault = (d: OrgDraft, from: string, to: string): OrgDraft => setDefault({ ...d, lines: d.lines.filter((l) => l.from !== from || l.to !== to) }, from, to, true);

/** Only when everything is open by default: a rule that says the same needs no line. */
const saysDefault = (line: OrgLine) => line.allTopics && line.endsAt === null && (line.maxPerDay ?? defaultPerDay(true)) === defaultPerDay(true) && line.topics.every((g) => g.companies === null);

/**
 * The panel edits the two directions of a pair together. With `saved`, a direction that is open by default gets a line of its own when the
 * change gives it another rule, and it loses the line when the rule goes back to the default.
 */
export function withRules(d: OrgDraft, a: string, b: string, change: (line: OrgLine) => Partial<OrgLine>, saved?: OrgDraft & { topics: TalkTopic[] }): OrgDraft {
  let result: OrgDraft = { ...d, lines: d.lines.map((l) => (between(a, b)(l) ? { ...l, ...change(l) } : l)) };
  if (!saved?.defaults) return result;
  for (const [from, to] of [[a, b], [b, a]]) {
    const old = defaultLine(from, to, saved.topics);
    const line = isDefault(d, from, to) ? { ...old, ...change(old) } : lineOf(result, from, to);
    if (!line) continue;
    const free = saysDefault(line);
    result = { ...setDefault(result, from, to, free), lines: [...result.lines.filter((l) => !(l.from === from && l.to === to)), ...(free ? [] : [line])] };
  }
  return result;
}

export function withBoss(d: OrgDraft, code: string, boss: string | null): OrgDraft {
  const bosses = { ...d.bosses };
  if (boss) bosses[code] = boss;
  else delete bosses[code];
  return { ...d, bosses };
}

// ── The companies of an agent ──────────────────────────────────────────────

const SHORT_NAMES: Record<string, string> = { ONELATAMPHARMA: 'OneLatam Pharma', ONELATAMONCO: 'OneLatam Onco', UNIDOSSIS: 'Unidossis', BIOSELECT: 'Bioselect', FARMADOSIS: 'Farmadosis' };
export function shortCompany(name: string): string {
  const code = name.trim().replace(/^laboratorios\s/i, '').replace(/ S\.A\.(S\.)?$/i, '').trim();
  return SHORT_NAMES[code] ?? companyLabel(code);
}
export function companyWords({ companies, allCompanies }: Pick<OrgAgent, 'companies' | 'allCompanies'>): string {
  if (allCompanies) return 'Todas las empresas';
  if (!companies.length) return 'Sin empresa registrada';
  return companies.length === 1 ? shortCompany(companies[0]) : `${shortCompany(companies[0])} y ${companies.length - 1} más`;
}
/** What the search of the chart reads. */
export const searchText = (a: OrgAgent) => [a.name, a.area ?? '', ...a.companies, ...a.companies.map(shortCompany), companyWords(a)].join(' ');

const grantOf = (line: Pick<OrgLine, 'topics'> | undefined, id: string) => line?.topics.find((g) => g.topic === id);

/** Turns a topic on or off for a pair. A topic that comes back has the companies that it has saved, also the ones of the other direction. A new one is for every company. */
export function withTopic(d: OrgDraft, a: string, b: string, id: string, saved: OrgDraft): OrgDraft {
  // Without the catalog a direction that is open by default stays as it is: it already has every topic.
  const on = grantOf(lineOf(d, a, b) ?? lineOf(d, b, a), id) !== undefined;
  return withRules(d, a, b, (l) => {
    if (on) return { topics: l.topics.filter((g) => g.topic !== id) };
    if (grantOf(l, id)) return {};
    const own = lineOf(saved, l.from, l.to);
    const before = own?.allTopics ? undefined : grantOf(own, id) ?? grantOf(lineOf(saved, l.to, l.from), id);
    return { topics: [...l.topics, { topic: id, companies: before?.companies ?? null }] };
  });
}
/** "All topics" leaves out the topics that a person chose one by one. A line that already has all of them stays as it is. */
export const withAllTopics = (d: OrgDraft, a: string, b: string, saved?: OrgDraft & { topics: TalkTopic[] }): OrgDraft => withRules(d, a, b, (l) => (l.allTopics ? {} : { allTopics: true, topics: [] }), saved);

/** The last day of the line, or '' without an end. */
export const dayOf = (line: OrgLine) => (line.endsAt === null ? '' : dateField(new Date(line.endsAt)));
export const endOf = (day: string) => endOfDay(day);

/** What stops the save, for the person that edits. */
export function problemOf(line: OrgLine, catalog: TalkTopic[], now: Date): { topics?: string; end?: string } {
  const day = line.endsAt === null ? null : Number.isNaN(Date.parse(line.endsAt)) ? '' : dayOf(line);
  const needsEnd = line.topics.some((g) => explicit(catalog, g.topic));
  return {
    ...(!line.allTopics && line.topics.length === 0 ? { topics: 'Elija al menos un tema.' } : {}),
    ...(day === null ? (needsEnd ? { end: 'Este tema necesita una fecha.' } : {}) : day < dateField(now) || day > lastDate(now) ? { end: 'Elija una fecha entre hoy y un año.' } : {}),
  };
}
export const isBroken = (d: OrgDraft, saved: OrgDraft, catalog: TalkTopic[], now: Date) =>
  d.lines.some((l) => !same(l, lineOf(saved, l.from, l.to)) && Object.keys(problemOf(l, catalog, now)).length > 0);

// ── Words ──────────────────────────────────────────────────────────────────

export function topicWords(line: Pick<OrgLine, 'allTopics' | 'topics'>, catalog: TalkTopic[]): string {
  const scoped = line.topics.some((g) => g.companies !== null);
  const labelOf = (id: string) => catalog.find((t) => t.id === id)?.label ?? id;
  const names = line.topics.map((g) => `${line.allTopics ? labelOf(g.topic).toLowerCase() : labelOf(g.topic)}${g.companies ? ` (solo ${g.companies.map(companyLabel).join(' y ')})` : ''}`);
  if (line.allTopics) return names.length ? `Todos los temas y ${names.join(' y ')}` : 'Todos los temas';
  return names.length === 0 ? 'Sin temas' : names.length > 2 ? (scoped ? names.join(', ') : `${names.length} temas`) : names.join(' y ');
}
export const endWords = (line: Pick<OrgLine, 'endsAt'>) => (line.endsAt === null ? 'sin vencimiento' : Number.isNaN(Date.parse(line.endsAt)) ? 'sin fecha válida' : `hasta el ${dateLabel(line.endsAt)}`);
export const ruleWords = (line: OrgLine, catalog: TalkTopic[]) => `${topicWords(line, catalog)}, ${endWords(line)}`;
export const DEFAULT_WORDS = 'Abierto por defecto';
export const canAsk = (from: string, to: string) => `${from} le puede preguntar a ${to}`;
export function directionWords(a: string, b: string, dir: Direction): string {
  return dir === 'both' ? `${a} y ${b} pueden preguntarse` : dir === 'ab' ? canAsk(a, b) : dir === 'ba' ? canAsk(b, a) : `${a} y ${b} no se comunican`;
}

/** The state of an agent on its card and in the list. */
export function talkWords(agents: OrgAgent[], d: OrgDraft, code: string): string {
  const count = partnersOf(agents, d, code).length;
  return count ? `Habla con ${count}` : d.defaults || linesOf(d, code).length ? 'Sin líneas activas' : 'Sin líneas todavía';
}
/** What an agent does with the selected one: `direction` goes from the agent to `other`. */
export const roleWords = (direction: Direction, other: string) => ({ ab: `Pregunta a ${other}`, ba: `Responde a ${other}`, both: 'Se preguntan', none: null })[direction];

export const isBlocked = (saved: Pick<OrgData, 'blocked'>, from: string, to: string) => saved.blocked.some((p) => p.from === from && p.to === to);

/** What two agents can talk about today. */
export interface LineSummary {
  /** The open directions. Two directions with the same rules go in one block. */
  open: Array<{ pairs: OrgPair[]; all: boolean; topics: Array<{ label: string; /** null: this topic has no companies. */ where: string | null }>; /** What "all topics" includes. */ included: string[]; /** What "all topics" leaves out. */ apart: string[]; end: string; perDay: number }>;
  closed: Array<OrgPair & { /** null: nobody opened it. */ why: string | null }>;
}
/** It reads only saved data. A line that a block stops is closed, also when its rules are still there. */
export function summaryOf(saved: Pick<OrgData, 'agents' | 'lines' | 'bosses' | 'blocked' | 'defaults'>, a: string, b: string, name: (code: string) => string, catalog: TalkTopic[]): LineSummary {
  const result: LineSummary = { open: [], closed: [] };
  const agentOf = (code: string) => saved.agents.find((x) => x.code === code);
  for (const [from, to] of [[a, b], [b, a]]) {
    const byDefault = isDefault(saved, from, to);
    const line = lineOf(saved, from, to) ?? (byDefault ? defaultLine(from, to, catalog) : undefined);
    // Every topic without an end allows the same as the default, also the explicit topics.
    const everything = byDefault || (saved.defaults !== undefined && line?.allTopics === true && line.endsAt === null);
    const why = agentOf(to)?.canReceive === false ? `${name(to)} recibe reportes, no preguntas.`
      : agentOf(from)?.blocked ? `${name(from)} tiene un bloqueo general. No le puede preguntar a ningún agente.`
      : isBlocked(saved, from, to) ? 'Está bloqueado: un administrador cerró este sentido.'
      // When everything is open by default, only a stored permission that ended leaves a direction without a line and without a block.
      : !line && saved.defaults ? 'Su permiso venció.' : null;
    if (!line || why) { result.closed.push({ from, to, why }); continue; }
    const block = {
      pairs: [{ from, to }], all: line.allTopics,
      topics: (byDefault ? [] : line.topics).map((g) => {
        const topic = catalog.find((t) => t.id === g.topic);
        return { label: topic?.label ?? g.topic, where: g.companies ? `Solo ${g.companies.map(companyLabel).join(' y ')}` : topic?.byCompany ? 'Todas las empresas' : null };
      }),
      included: line.allTopics ? catalog.filter((t) => everything || !t.explicit).map((t) => t.label) : [],
      apart: line.allTopics && !everything ? catalog.filter((t) => t.explicit && !grantOf(line, t.id)).map((t) => t.label) : [],
      end: byDefault ? `${DEFAULT_WORDS.toLowerCase()}, ${endWords(line)}` : endWords(line), perDay: line.maxPerDay ?? defaultPerDay(saved.defaults !== undefined),
    };
    const first = result.open[0];
    if (first && same({ ...first, pairs: 0 }, { ...block, pairs: 0 })) first.pairs.push({ from, to });
    else result.open.push(block);
  }
  return result;
}
/** Whether the draft of this pair is not the saved one. */
export const isPairChanged = (saved: OrgDraft, draft: OrgDraft, a: string, b: string) => [[a, b], [b, a]].some(([from, to]) => !same(lineOf(saved, from, to), lineOf(draft, from, to)) || isDefault(saved, from, to) !== isDefault(draft, from, to));

/** Every change of the draft in words, and the same changes for the server. `unblocks`: the lines that need the extra confirmation. */
export function changesOf(saved: OrgDraft & Pick<OrgData, 'version' | 'blocked'>, draft: OrgDraft, name: (code: string) => string, catalog: TalkTopic[]): { words: string[]; unblocks: OrgPair[]; save: OrgSave } {
  const words: string[] = [];
  const unblocks: OrgPair[] = [];
  const save: OrgSave = { bosses: [], lines: [], version: saved.version };
  for (const agent of new Set([...Object.keys(saved.bosses), ...Object.keys(draft.bosses)])) {
    const boss = bossOf(draft, agent);
    if (boss === bossOf(saved, agent)) continue;
    save.bosses.push({ agent, boss });
    words.push(boss ? `${name(agent)} queda a cargo de ${name(boss)}` : `${name(agent)} queda sin jefe`);
  }
  for (const line of draft.lines) {
    const old = lineOf(saved, line.from, line.to);
    if (old && same(old, line)) continue;
    save.lines.push({ ...line, open: true });
    const closed = isBlocked(saved, line.from, line.to);
    if (closed) unblocks.push({ from: line.from, to: line.to });
    words.push(old || isDefault(saved, line.from, line.to) ? `${canAsk(name(line.from), name(line.to))}. Ahora: ${ruleWords(line, catalog)}` : `${closed ? 'Se quita un bloqueo' : 'Nueva línea'}: ${canAsk(name(line.from), name(line.to))}. ${ruleWords(line, catalog)}`);
  }
  for (const line of saved.lines) {
    if (isOpen(draft, line.from, line.to)) continue;
    save.lines.push({ ...line, open: false });
    words.push(`${saved.defaults ? 'Se bloquea' : 'Se quita'}: ${canAsk(name(line.from), name(line.to))}`);
  }
  // Closing what is open by default stores a block, because the absence of a row means open.
  for (const from of Object.keys(saved.defaults ?? {})) {
    for (const to of defaultsFrom(saved, from)) {
      if (isOpen(draft, from, to)) continue;
      save.lines.push({ ...NEW_LINE, from, to, open: false });
      words.push(`Se bloquea: ${canAsk(name(from), name(to))}`);
    }
  }
  for (const from of Object.keys(draft.defaults ?? {})) {
    for (const to of defaultsFrom(draft, from)) {
      if (isDefault(saved, from, to)) continue;
      save.lines.push({ ...NEW_LINE, maxPerDay: defaultPerDay(true), from, to, open: true });
      const closed = isBlocked(saved, from, to);
      if (closed) unblocks.push({ from, to });
      words.push(`${closed ? 'Se quita un bloqueo. ' : ''}Vuelve a ${DEFAULT_WORDS}: ${canAsk(name(from), name(to))}`);
    }
  }
  return { words, unblocks, save };
}

/** A stored change in words. null: this record is not one that a person reads here. */
export function historyWords(record: { from: string; to: string | null; before: unknown; after: unknown }, catalog: TalkTopic[], openByDefault = false): string | null {
  const { from, to } = record;
  type Stored = Partial<OrgLine> & { kind?: string; boss?: string | null; blocked?: boolean };
  const after = record.after as Stored | null;
  const before = record.before as Stored | null;
  if (!after) return null;
  if (after.kind === 'boss') return to ? `${from} queda a cargo de ${to}` : `${from} queda sin jefe`;
  if (to === null) return after.blocked ? `${from} no le puede preguntar a ningún agente` : `${from}: cambió el permiso para todos los agentes`;
  if (after.blocked) return `${openByDefault ? 'Se bloqueó' : 'Se quitó'}: ${canAsk(from, to)}`;
  const line: OrgLine = { from, to, allTopics: after.allTopics === true, topics: after.topics ?? [], maxPerDay: after.maxPerDay ?? null, endsAt: after.endsAt ?? null };
  if (openByDefault && saysDefault(line)) return `Vuelve a ${DEFAULT_WORDS}: ${canAsk(from, to)}`;
  const words = `${canAsk(from, to)}. ${ruleWords(line, catalog)}`;
  return before && !before.blocked ? `Ajuste: ${words}` : words;
}
