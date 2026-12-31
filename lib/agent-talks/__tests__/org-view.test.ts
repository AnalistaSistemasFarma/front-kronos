import { describe, expect, it } from 'vitest';
import { changesOf, directionOf, historyWords, isBroken, isUnder, lineKey, linesOf, problemOf, withBoss, withDirection, withRules, withTopic, type OrgDraft, type OrgLine } from '../org-view';

const NOW = new Date('2030-01-10T16:00:00Z');
const topics = [{ id: 'sales', label: 'Ventas', byCompany: true }, { id: 'stock', label: 'Inventario', byCompany: true }, { id: 'notes', label: 'Notas', byCompany: false, explicit: true }];
const line = (from: string, to: string, more: Partial<OrgLine> = {}): OrgLine => ({ from, to, allTopics: true, topics: [], maxPerDay: 20, endsAt: null, ...more });
const saved: OrgDraft & { version: string } = { bosses: { a: 'top', b: 'a' }, lines: [line('top', 'a')], version: 'v1' };
const name = (code: string) => code.toUpperCase();

describe('hierarchy', () => {
  it('the boss goes first in the key of a pair', () => {
    expect(lineKey(saved, 'a', 'top')).toBe('top|a');
    expect(lineKey(saved, 'top', 'a')).toBe('top|a');
    expect(lineKey(saved, 'c', 'b')).toBe('b|c');
  });
  it('knows who works under whom, and ends with a broken hierarchy', () => {
    expect(isUnder(saved, 'b', 'top')).toBe(true);
    expect(isUnder(saved, 'top', 'b')).toBe(false);
    expect(isUnder({ bosses: { a: 'b', b: 'a' }, lines: [] }, 'a', 'c')).toBe(false);
  });
  it('a new boss changes no line', () => {
    const next = withBoss(saved, 'c', 'top');
    expect(next.bosses.c).toBe('top');
    expect(next.lines).toEqual(saved.lines);
    expect(withBoss(saved, 'a', null).lines).toEqual(saved.lines);
  });
});

describe('lines', () => {
  it('opens and closes each direction', () => {
    expect(directionOf(saved, 'top', 'a')).toBe('ab');
    expect(directionOf(saved, 'a', 'top')).toBe('ba');
    for (const next of ['both', 'ab', 'ba', 'none'] as const) expect(directionOf(withDirection(saved, 'top', 'a', next), 'top', 'a')).toBe(next);
    expect(linesOf(withDirection(saved, 'top', 'a', 'both'), 'a')).toEqual(['top|a']);
  });
  it('a direction that opens copies the topics, not the limit', () => {
    const some: OrgDraft = { bosses: {}, lines: [line('a', 'b', { allTopics: false, topics: [{ topic: 'sales', companies: ['X'] }], maxPerDay: 3 })] };
    expect(withDirection(some, 'a', 'b', 'both').lines).toEqual([some.lines[0], { ...some.lines[0], from: 'b', to: 'a', maxPerDay: null }]);
  });
  it('a line that closes and opens again is the saved one', () => {
    const closed = withDirection(saved, 'top', 'a', 'none', saved);
    expect(changesOf(saved, withDirection(closed, 'top', 'a', 'ab', saved), name, topics).words).toEqual([]);
  });
  it('the rules of a pair change together, and the other pairs stay', () => {
    const wide = withDirection({ ...saved, lines: [...saved.lines, line('b', 'c')] }, 'top', 'a', 'both');
    const next = withRules(wide, 'a', 'top', () => ({ allTopics: false }));
    expect(next.lines.map((l) => l.allTopics)).toEqual([true, false, false]);
  });
  it('a topic turns on and off', () => {
    expect(withTopic([], 'sales')).toEqual([{ topic: 'sales', companies: null }]);
    expect(withTopic([{ topic: 'sales', companies: ['X'] }], 'sales')).toEqual([]);
  });
  it('says what stops the save', () => {
    expect(problemOf(line('a', 'b'), topics, NOW)).toEqual({});
    expect(problemOf(line('a', 'b', { allTopics: false }), topics, NOW)).toHaveProperty('topics');
    expect(problemOf(line('a', 'b', { topics: [{ topic: 'notes', companies: null }] }), topics, NOW)).toEqual({ end: 'Este tema necesita una fecha.' });
    for (const endsAt of ['', '2030-01-09T00:00:00Z', '2032-01-01T00:00:00Z']) expect(problemOf(line('a', 'b', { endsAt }), topics, NOW)).toHaveProperty('end');
    // A stored line that nobody touched does not stop the other changes.
    const old = { ...saved, lines: [line('a', 'b', { allTopics: false })] };
    expect(isBroken(old, old, topics, NOW)).toBe(false);
    expect(isBroken(old, saved, topics, NOW)).toBe(true);
  });
});

describe('words', () => {
  it('says every change, and sends only what changed', () => {
    const draft = withBoss(withDirection(withDirection(saved, 'top', 'a', 'none'), 'b', 'c', 'ab'), 'b', null);
    const { words, save } = changesOf(saved, draft, name, topics);
    expect(words).toEqual(['B queda sin jefe', 'Nueva línea: B puede preguntarle a C. Todos los temas, sin vencimiento', 'Se quita: TOP puede preguntarle a A']);
    expect(save).toEqual({ version: 'v1', bosses: [{ agent: 'b', boss: null }], lines: [{ ...line('b', 'c'), maxPerDay: null, open: true }, { ...line('top', 'a'), open: false }] });
  });
  it('reads the stored history', () => {
    const say = (before: unknown, after: unknown, to: string | null = 'B') => historyWords({ from: 'A', to, before, after }, topics);
    expect(say(null, { kind: 'boss', boss: 'b' })).toBe('A queda a cargo de B');
    expect(say(null, { kind: 'boss', boss: null }, null)).toBe('A queda sin jefe');
    expect(say(null, line('a', 'b'))).toBe('A puede preguntarle a B. Todos los temas, sin vencimiento');
    expect(say(line('a', 'b'), line('a', 'b', { allTopics: false, topics: [{ topic: 'sales', companies: null }] }))).toBe('Ajuste: A puede preguntarle a B. Ventas, sin vencimiento');
    expect(say(line('a', 'b'), { ...line('a', 'b'), blocked: true })).toBe('Se quitó: A puede preguntarle a B');
    expect(say(null, { blocked: true }, null)).toBe('A no puede preguntarle a ningún agente');
    expect(say(null, null)).toBeNull();
  });
});
