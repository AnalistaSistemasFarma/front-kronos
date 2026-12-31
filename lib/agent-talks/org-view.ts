import type { TopicGrant } from './rules';
import { DEFAULT_PER_DAY, dateField, dateLabel, endOfDay, lastDate, type TalkTopic } from './view';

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
}
export interface OrgLine { from: string; to: string; allTopics: boolean; topics: TopicGrant[]; /** null: a new line, with the limit that it had before or the usual one. */ maxPerDay: number | null; endsAt: string | null }
export interface OrgDraft { bosses: Record<string, string>; lines: OrgLine[] }
export interface OrgHistory { at: string; by: string; text: string }
export interface OrgData extends OrgDraft { agents: OrgAgent[]; topics: TalkTopic[]; history: OrgHistory[]; version: string; canEdit: boolean }
export type Direction = 'both' | 'ab' | 'ba' | 'none';
/** What the server gets: only what changed. */
export interface OrgSave { bosses: Array<{ agent: string; boss: string | null }>; lines: Array<OrgLine & { open: boolean }>; version: string }

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
export const lineOf = (d: OrgDraft, from: string, to: string) => d.lines.find((l) => l.from === from && l.to === to);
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
  const [out, back] = [lineOf(d, a, b), lineOf(d, b, a)];
  return out && back ? 'both' : out ? 'ab' : back ? 'ba' : 'none';
}

const NEW_LINE = { allTopics: true, topics: [], maxPerDay: null, endsAt: null };

/** A direction that opens copies the topics and the end of the other direction. A line that was there keeps everything that it had. */
export function withDirection(d: OrgDraft, a: string, b: string, next: Direction, saved?: OrgDraft): OrgDraft {
  const old = d.lines.find(between(a, b));
  const open = (from: string, to: string): OrgLine =>
    lineOf(d, from, to) ?? (saved && lineOf(saved, from, to)) ?? { ...(old ? { ...old, maxPerDay: null } : NEW_LINE), from, to };
  return {
    ...d,
    lines: [...d.lines.filter((l) => !between(a, b)(l)), ...(next === 'ab' || next === 'both' ? [open(a, b)] : []), ...(next === 'ba' || next === 'both' ? [open(b, a)] : [])],
  };
}

/** The panel edits the two directions of a pair together. */
export const withRules = (d: OrgDraft, a: string, b: string, change: (line: OrgLine) => Partial<OrgLine>): OrgDraft =>
  ({ ...d, lines: d.lines.map((l) => (between(a, b)(l) ? { ...l, ...change(l) } : l)) });

export function withBoss(d: OrgDraft, code: string, boss: string | null): OrgDraft {
  const bosses = { ...d.bosses };
  if (boss) bosses[code] = boss;
  else delete bosses[code];
  return { ...d, bosses };
}

/** A topic that nobody chose before arrives for every company. The grants that stay keep their companies. */
export const withTopic = (topics: TopicGrant[], id: string): TopicGrant[] =>
  topics.some((g) => g.topic === id) ? topics.filter((g) => g.topic !== id) : [...topics, { topic: id, companies: null }];

const explicit = (catalog: TalkTopic[], id: string) => catalog.some((t) => t.id === id && t.explicit);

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
  const names = line.topics.map((g) => catalog.find((t) => t.id === g.topic)?.label ?? g.topic);
  if (line.allTopics) return names.length ? `Todos los temas y ${names.join(' y ').toLowerCase()}` : 'Todos los temas';
  return names.length === 0 ? 'Sin temas' : names.length > 2 ? `${names.length} temas` : names.join(' y ');
}
export const endWords = (line: Pick<OrgLine, 'endsAt'>) => (line.endsAt === null ? 'sin vencimiento' : Number.isNaN(Date.parse(line.endsAt)) ? 'sin fecha válida' : `hasta el ${dateLabel(line.endsAt)}`);
export const ruleWords = (line: OrgLine, catalog: TalkTopic[]) => `${topicWords(line, catalog)}, ${endWords(line)}`;
export const canAsk = (from: string, to: string) => `${from} puede preguntarle a ${to}`;
export function directionWords(a: string, b: string, dir: Direction): string {
  return dir === 'both' ? `${a} y ${b} pueden preguntarse` : dir === 'ab' ? canAsk(a, b) : dir === 'ba' ? canAsk(b, a) : `${a} y ${b} no se comunican`;
}

/** Every change of the draft in words, and the same changes for the server. */
export function changesOf(saved: OrgDraft & { version: string }, draft: OrgDraft, name: (code: string) => string, catalog: TalkTopic[]): { words: string[]; save: OrgSave } {
  const words: string[] = [];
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
    words.push(old ? `${canAsk(name(line.from), name(line.to))}. Ahora: ${ruleWords(line, catalog)}` : `Nueva línea: ${canAsk(name(line.from), name(line.to))}. ${ruleWords(line, catalog)}`);
  }
  for (const line of saved.lines) {
    if (lineOf(draft, line.from, line.to)) continue;
    save.lines.push({ ...line, open: false });
    words.push(`Se quita: ${canAsk(name(line.from), name(line.to))}`);
  }
  return { words, save };
}

/** A stored change in words. null: this record is not one that a person reads here. */
export function historyWords(record: { from: string; to: string | null; before: unknown; after: unknown }, catalog: TalkTopic[]): string | null {
  const { from, to } = record;
  type Stored = Partial<OrgLine> & { kind?: string; boss?: string | null; blocked?: boolean };
  const after = record.after as Stored | null;
  const before = record.before as Stored | null;
  if (!after) return null;
  if (after.kind === 'boss') return to ? `${from} queda a cargo de ${to}` : `${from} queda sin jefe`;
  if (to === null) return after.blocked ? `${from} no puede preguntarle a ningún agente` : `${from}: cambió el permiso para todos los agentes`;
  if (after.blocked) return `Se quitó: ${canAsk(from, to)}`;
  const line: OrgLine = { from, to, allTopics: after.allTopics === true, topics: after.topics ?? [], maxPerDay: null, endsAt: after.endsAt ?? null };
  const words = `${canAsk(from, to)}. ${ruleWords(line, catalog)}`;
  return before && !before.blocked ? `Ajuste: ${words}` : words;
}

export const LINE_LIMIT = DEFAULT_PER_DAY;
