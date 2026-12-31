import { describe, expect, it } from 'vitest';
import {
  changesOf, companyWords, directionOf, historyWords, isBroken, isPairChanged, isUnder, lineKey, lineOf, linesOf, liveDirection, partnersOf, problemOf, roleWords, searchText, shortCompany, summaryOf, talkWords, withAllTopics, withBoss, withDefault, withDirection, withLine, withRules, withTopic,
  type OrgAgent, type OrgData, type OrgDraft, type OrgLine,
} from '../org-view';

const NOW = new Date('2030-01-10T16:00:00Z');
const topics = [{ id: 'sales', label: 'Ventas', byCompany: true }, { id: 'stock', label: 'Inventario', byCompany: true }, { id: 'notes', label: 'Notas', byCompany: false, explicit: true }];
const line = (from: string, to: string, more: Partial<OrgLine> = {}): OrgLine => ({ from, to, allTopics: true, topics: [], maxPerDay: 20, endsAt: null, ...more });
const saved: OrgDraft & Pick<OrgData, 'version' | 'blocked'> = { bosses: { a: 'top', b: 'a' }, lines: [line('top', 'a')], blocked: [], version: 'v1' };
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
    for (const next of ['both', 'ab', 'ba', 'none'] as const) expect(directionOf(withDirection(saved, 'top', 'a', next, topics), 'top', 'a')).toBe(next);
    expect(linesOf(withDirection(saved, 'top', 'a', 'both', topics), 'a')).toEqual(['top|a']);
  });
  it('a direction that opens copies the topics, not the limit', () => {
    const some: OrgDraft = { bosses: {}, lines: [line('a', 'b', { allTopics: false, topics: [{ topic: 'sales', companies: ['X'] }], maxPerDay: 3 })] };
    expect(withDirection(some, 'a', 'b', 'both', topics).lines).toEqual([some.lines[0], { ...some.lines[0], from: 'b', to: 'a', maxPerDay: null }]);
  });
  it('a line that closes and opens again is the saved one', () => {
    const closed = withDirection(saved, 'top', 'a', 'none', topics, saved);
    expect(changesOf(saved, withDirection(closed, 'top', 'a', 'ab', topics, saved), name, topics).words).toEqual([]);
  });
  it('the rules of a pair change together, and the other pairs stay', () => {
    const wide = withDirection({ ...saved, lines: [...saved.lines, line('b', 'c')] }, 'top', 'a', 'both', topics);
    const next = withRules(wide, 'a', 'top', () => ({ allTopics: false }));
    expect(next.lines.map((l) => l.allTopics)).toEqual([true, false, false]);
  });
  it('a topic turns on and off, and comes back with the companies that it has saved', () => {
    const scoped = { topic: 'sales', companies: ['X'] };
    const one: OrgDraft = { bosses: {}, lines: [line('a', 'b', { allTopics: false, topics: [scoped] })] };
    const off = withTopic(one, 'a', 'b', 'sales', one);
    expect(off.lines[0].topics).toEqual([]);
    expect(withTopic(off, 'a', 'b', 'sales', one).lines).toEqual(one.lines);
    expect(withTopic(off, 'a', 'b', 'stock', one).lines[0].topics).toEqual([{ topic: 'stock', companies: null }]);
    // Also in the new direction of the line.
    const both = withDirection(off, 'a', 'b', 'both', topics, one);
    expect(withTopic(both, 'a', 'b', 'sales', one).lines.map((l) => l.topics)).toEqual([[scoped], [scoped]]);
  });
  it('a topic that a person gives one by one never goes to the new direction', () => {
    const endsAt = '2030-02-01T00:00:00.000Z';
    const cases: Array<[boolean, OrgLine['topics']]> = [[false, [{ topic: 'sales', companies: ['X'] }]], [true, []]];
    for (const [allTopics, own] of cases) {
      const one: OrgDraft = { bosses: {}, lines: [line('a', 'b', { allTopics, topics: [...own, { topic: 'notes', companies: null }], endsAt })] };
      const both = withDirection(one, 'a', 'b', 'both', topics, one);
      expect(lineOf(both, 'a', 'b')).toEqual(one.lines[0]);
      expect(lineOf(both, 'b', 'a')?.topics).toEqual(own);
    }
  });
  it('"all topics" leaves out the topics of one person, and does not touch a line that already has all', () => {
    const notes = [{ topic: 'notes', companies: null }];
    const some: OrgDraft = { bosses: {}, lines: [line('a', 'b', { allTopics: false, topics: notes })] };
    expect(withAllTopics(some, 'a', 'b').lines[0]).toMatchObject({ allTopics: true, topics: [] });
    const all: OrgDraft = { bosses: {}, lines: [line('a', 'b', { topics: notes })] };
    expect(withAllTopics(all, 'a', 'b')).toEqual(all);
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
    const draft = withBoss(withDirection(withDirection(saved, 'top', 'a', 'none', topics), 'b', 'c', 'ab', topics), 'b', null);
    const { words, save } = changesOf(saved, draft, name, topics);
    expect(words).toEqual(['B queda sin jefe', 'Nueva línea: B le puede preguntar a C. Todos los temas, sin vencimiento', 'Se quita: TOP le puede preguntar a A']);
    expect(save).toEqual({ version: 'v1', bosses: [{ agent: 'b', boss: null }], lines: [{ ...line('b', 'c'), maxPerDay: null, open: true }, { ...line('top', 'a'), open: false }] });
  });
  it('shows the companies of a topic', () => {
    const draft = { ...saved, lines: [line('top', 'a', { allTopics: false, topics: [{ topic: 'sales', companies: ['RYAN'] }] })] };
    expect(changesOf(saved, draft, name, topics).words[0]).toMatch(/^TOP le puede preguntar a A\. Ahora: Ventas \(solo .*Ryan.*\), sin vencimiento$/i);
  });
  it('a line over a block is not a new line, and needs its own confirmation', () => {
    const closed = { ...saved, blocked: [{ from: 'b', to: 'c' }] };
    const { words, unblocks } = changesOf(closed, withDirection(closed, 'b', 'c', 'both', topics, closed), name, topics);
    expect(unblocks).toEqual([{ from: 'b', to: 'c' }]);
    expect(words).toEqual(['Se quita un bloqueo: B le puede preguntar a C. Todos los temas, sin vencimiento', 'Nueva línea: C le puede preguntar a B. Todos los temas, sin vencimiento']);
    expect(changesOf(saved, withDirection(saved, 'b', 'c', 'ab', topics), name, topics).unblocks).toEqual([]);
  });
  it('reads the stored history', () => {
    const say = (before: unknown, after: unknown, to: string | null = 'B') => historyWords({ from: 'A', to, before, after }, topics);
    expect(say(null, { kind: 'boss', boss: 'b' })).toBe('A queda a cargo de B');
    expect(say(null, { kind: 'boss', boss: null }, null)).toBe('A queda sin jefe');
    expect(say(null, line('a', 'b'))).toBe('A le puede preguntar a B. Todos los temas, sin vencimiento');
    expect(say(line('a', 'b'), line('a', 'b', { allTopics: false, topics: [{ topic: 'sales', companies: null }] }))).toBe('Ajuste: A le puede preguntar a B. Ventas, sin vencimiento');
    expect(say(line('a', 'b'), { ...line('a', 'b'), blocked: true })).toBe('Se quitó: A le puede preguntar a B');
    expect(say(null, { blocked: true }, null)).toBe('A no le puede preguntar a ningún agente');
    expect(say(null, null)).toBeNull();
  });
});

const agent = (code: string, more: Partial<OrgAgent> = {}): OrgAgent => ({ code, name: name(code), avatarUrl: null, avatarVersion: null, area: null, operator: null, connected: true, canReceive: true, blocked: false, companies: [], allCompanies: false, ...more });

describe('who an agent talks with', () => {
  const people = ['top', 'a', 'b', 'c', 'd'].map((c) => agent(c));
  const talks = (lines: OrgLine[], agents = people): OrgDraft & { agents: OrgAgent[] } => ({ bosses: { a: 'top', b: 'top' }, lines, agents });
  const say = ({ agents, ...d }: OrgDraft & { agents: OrgAgent[] }, code: string) => talkWords(agents, d, code);

  it('counts each other agent once, in any direction', () => {
    const d = talks([line('c', 'd'), line('d', 'c'), line('b', 'c')]);
    expect(partnersOf(people, d, 'c')).toEqual(['b', 'd']);
    expect(say(d, 'c')).toBe('Habla con 2');
    expect(say(d, 'd')).toBe('Habla con 1');
  });
  it('a boss counts only with a line', () => {
    const d = talks([line('top', 'a')]);
    expect(say(d, 'top')).toBe('Habla con 1');
    expect(say(d, 'a')).toBe('Habla con 1');
    expect(say(d, 'b')).toBe('Sin líneas todavía');
  });
  it('a line that a general block stops does not count', () => {
    const agents = people.map((p) => (p.code === 'c' ? { ...p, blocked: true } : p.code === 'top' ? { ...p, canReceive: false } : p));
    const d = talks([line('c', 'd'), line('b', 'c'), line('b', 'top')], agents);
    expect(liveDirection(agents, d, 'c', 'd')).toBe('none');
    expect(partnersOf(agents, d, 'c')).toEqual(['b']);
    expect(say(d, 'd')).toBe('Sin líneas activas');
    expect(say(d, 'top')).toBe('Sin líneas activas');
  });
  it('says what the other agent does', () => {
    expect((['ab', 'ba', 'both', 'none'] as const).map((d) => roleWords(d, 'C'))).toEqual(['Pregunta a C', 'Responde a C', 'Se preguntan', null]);
  });
});

describe('the companies of an agent', () => {
  it('says one, several, all or none', () => {
    expect(companyWords(agent('a', { companies: ['LABORATORIOS RYAN'] }))).toBe(shortCompany('LABORATORIOS RYAN'));
    expect(shortCompany('LABORATORIOS RYAN')).toMatch(/^ryan$/i);
    expect(shortCompany('ONELATAMPHARMA S.A.S.')).toBe('OneLatam Pharma');
    expect(companyWords(agent('a', { companies: ['GSS', 'KELAB', 'RYAN'] }))).toBe('GSS y 2 más');
    expect(companyWords(agent('a', { companies: ['GSS', 'KELAB'], allCompanies: true }))).toBe('Todas las empresas');
    expect(companyWords(agent('a'))).toBe('Sin empresa registrada');
  });
  it('the search reads the stored name and the short one of every company', () => {
    const text = searchText(agent('a', { area: 'Compras', companies: ['GSS', 'ONELATAMPHARMA'] }));
    for (const part of ['A', 'Compras', 'GSS', 'ONELATAMPHARMA', 'OneLatam Pharma']) expect(text).toContain(part);
  });
});

describe('what two agents can talk about', () => {
  const of = (more: Partial<Pick<OrgData, 'agents' | 'lines' | 'blocked'>>) => summaryOf({ agents: [agent('a'), agent('b')], bosses: {}, lines: [], blocked: [], ...more }, 'a', 'b', name, topics);
  it('says nothing is open without a line', () => {
    expect(of({})).toEqual({ open: [], closed: [{ from: 'a', to: 'b', why: null }, { from: 'b', to: 'a', why: null }] });
  });
  it('lists what "all topics" includes, and what is given apart', () => {
    const { open, closed } = of({ lines: [line('a', 'b', { maxPerDay: 7 })] });
    expect(open).toEqual([{ pairs: [{ from: 'a', to: 'b' }], all: true, topics: [], included: ['Ventas', 'Inventario'], apart: ['Notas'], end: 'sin vencimiento', perDay: 7 }]);
    expect(closed).toEqual([{ from: 'b', to: 'a', why: null }]);
    const given = of({ lines: [line('a', 'b', { topics: [{ topic: 'notes', companies: null }] })] }).open[0];
    expect(given).toMatchObject({ topics: [{ label: 'Notas', where: null }], apart: [] });
  });
  it('joins two equal directions, and shows two blocks when they are different', () => {
    expect(of({ lines: [line('a', 'b'), line('b', 'a')] }).open.map((o) => o.pairs)).toEqual([[{ from: 'a', to: 'b' }, { from: 'b', to: 'a' }]]);
    const { open } = of({ lines: [line('a', 'b'), line('b', 'a', { allTopics: false, topics: [{ topic: 'sales', companies: ['RYAN'] }, { topic: 'stock', companies: null }] })] });
    expect(open).toHaveLength(2);
    expect(open[1]).toMatchObject({ pairs: [{ from: 'b', to: 'a' }], all: false, included: [], topics: [{ label: 'Ventas', where: expect.stringMatching(/^Solo .*ryan/i) }, { label: 'Inventario', where: 'Todas las empresas' }] });
    // A different limit is a difference.
    expect(of({ lines: [line('a', 'b'), line('b', 'a', { maxPerDay: 1 })] }).open).toHaveLength(2);
  });
  it('says why a direction is closed, also when its line is still there', () => {
    expect(of({ blocked: [{ from: 'a', to: 'b' }] }).closed[0].why).toContain('un administrador cerró este sentido');
    expect(of({ agents: [agent('a'), agent('b', { canReceive: false })], lines: [line('a', 'b')] })).toMatchObject({ open: [], closed: [{ why: 'B recibe reportes, no preguntas.' }, { why: null }] });
    expect(of({ agents: [agent('a', { blocked: true }), agent('b')], lines: [line('a', 'b')] })).toMatchObject({ open: [], closed: [{ why: expect.stringContaining('bloqueo general') }, { why: null }] });
  });
  it('knows when the draft of the pair is not the saved one', () => {
    expect(isPairChanged(saved, saved, 'a', 'top')).toBe(false);
    expect(isPairChanged(saved, withDirection(saved, 'top', 'a', 'none', topics), 'a', 'top')).toBe(true);
    expect(isPairChanged(saved, withDirection(saved, 'b', 'c', 'ab', topics), 'a', 'top')).toBe(false);
  });
});

describe('open by default', () => {
  const agent = (code: string): OrgAgent => ({ code, name: code, avatarUrl: null, connected: true, canReceive: true, blocked: false, operator: null, area: null, companies: [], allCompanies: false }) as unknown as OrgAgent;
  const open = { bosses: { a: 'top' }, lines: [line('top', 'a')], blocked: [], version: 'v1', topics, agents: ['top', 'a', 'b'].map(agent), defaults: { top: ['b'], a: ['b', 'top'], b: ['a', 'top'] } } as unknown as OrgData;
  const words = (draft: OrgDraft) => changesOf(open, draft, name, topics);
  it('counts as open without a line of its own', () => {
    expect(liveDirection(open.agents, open, 'a', 'b')).toBe('both');
    expect(linesOf(open, 'b')).toEqual([]);
    expect(partnersOf(open.agents, open, 'b')).toHaveLength(2);
  });
  it('closing a direction asks the server for a block, and opening it again changes nothing', () => {
    const closed = withDirection(open, 'a', 'b', 'ba', topics, open);
    expect(words(closed).words).toEqual(['Se bloquea: A le puede preguntar a B']);
    expect(words(closed).save.lines).toMatchObject([{ from: 'a', to: 'b', open: false }]);
    expect(words(withDirection(closed, 'a', 'b', 'both', topics, open)).words).toEqual([]);
  });
  it('another rule gives each open direction a line, and the same rule as the default removes it', () => {
    const limited = withRules(open, 'a', 'b', () => ({ allTopics: false, topics: [{ topic: 'sales', companies: null }] }), open);
    expect(limited.lines).toHaveLength(3);
    expect(isPairChanged(open, limited, 'a', 'b')).toBe(true);
    expect(words(limited).words[0]).toBe('A le puede preguntar a B. Ahora: Ventas, sin vencimiento');
    expect(words(withRules(limited, 'a', 'b', () => ({ allTopics: true, topics: [] }), open)).words).toEqual([]);
  });
  describe('goes back to the default', () => {
    const shut = { ...open, blocked: [{ from: 'a', to: 'b' }], defaults: { ...open.defaults, a: ['top'] } } as OrgData;
    const limit = line('a', 'b', { allTopics: false, topics: [{ topic: 'sales', companies: null }] });
    const limited = { ...shut, blocked: [], lines: [...open.lines, limit] } as OrgData;
    const back = { from: 'a', to: 'b', open: true, allTopics: true, topics: [], maxPerDay: 1000, endsAt: null };
    it('a blocked pair, with its own confirmation', () => {
      const next = withLine(shut, 'a', 'b', topics, shut);
      expect(next.lines).toEqual(shut.lines);
      expect(next.defaults).toEqual(open.defaults);
      const { words: said, unblocks, save } = changesOf(shut, next, name, topics);
      expect(said).toEqual(['Se quita un bloqueo. Vuelve a Abierto por defecto: A le puede preguntar a B']);
      expect(unblocks).toEqual([{ from: 'a', to: 'b' }]);
      expect(save.lines).toEqual([back]);
    });
    it('a limited pair, in one step', () => {
      const next = withDefault(limited, 'a', 'b');
      expect(next.lines).toEqual(open.lines);
      const { words: said, unblocks, save } = changesOf(limited, next, name, topics);
      expect(said).toEqual(['Vuelve a Abierto por defecto: A le puede preguntar a B']);
      expect([unblocks, save.lines]).toEqual([[], [back]]);
    });
    it('a limited pair, when its rules say the same as the default', () => {
      const widen = (maxPerDay: number) => {
        const from = { ...limited, lines: [...open.lines, { ...limit, maxPerDay }] } as OrgData;
        return withRules(from, 'a', 'b', () => ({ allTopics: true, topics: [] }), from);
      };
      expect(widen(1000).defaults).toEqual(open.defaults);
      // A stored limit of 20 is a limit of its own: the pair keeps its line.
      expect(widen(20).lines).toContainEqual(line('a', 'b', { maxPerDay: 20 }));
    });
    it('a limited pair that closes and opens again keeps its limit', () => {
      const closed = withDirection(limited, 'a', 'b', 'ba', topics, limited);
      expect(changesOf(limited, closed, name, topics).words).toEqual(['Se bloquea: A le puede preguntar a B']);
      expect(changesOf(limited, withDirection(closed, 'a', 'b', 'both', topics, limited), name, topics).words).toEqual([]);
    });
    it('a permission of every topic with another daily limit leaves out no topic', () => {
      const wide = { ...limited, lines: [...open.lines, line('a', 'b', { maxPerDay: 5 })] } as OrgData;
      expect(summaryOf(wide, 'a', 'b', name, topics).open[0]).toMatchObject({ included: ['Ventas', 'Inventario', 'Notas'], apart: [], perDay: 5 });
      expect(summaryOf({ ...wide, defaults: undefined }, 'a', 'b', name, topics).open[0]).toMatchObject({ included: ['Ventas', 'Inventario'], apart: ['Notas'] });
    });
    it('the history says it, and only in this mode', () => {
      const say = (after: unknown, byDefault: boolean) => historyWords({ from: 'A', to: 'B', before: { blocked: true }, after }, topics, byDefault);
      expect(say(line('a', 'b', { maxPerDay: 1000 }), true)).toBe('Vuelve a Abierto por defecto: A le puede preguntar a B');
      expect(say(line('a', 'b'), false)).toBe('A le puede preguntar a B. Todos los temas, sin vencimiento');
      expect(say(line('a', 'b', { maxPerDay: 5 }), true)).toBe('A le puede preguntar a B. Todos los temas, sin vencimiento');
      expect(say({ ...line('a', 'b'), blocked: true }, true)).toBe('Se bloqueó: A le puede preguntar a B');
    });
  });
  it('says it in the summary with every topic, and says that a stored permission ended', () => {
    const both = summaryOf(open, 'a', 'b', name, topics);
    expect(both.open).toMatchObject([{ all: true, included: ['Ventas', 'Inventario', 'Notas'], apart: [], end: 'abierto por defecto, sin vencimiento', perDay: 1000 }]);
    expect(both.open[0].pairs).toHaveLength(2);
    expect(summaryOf({ ...open, defaults: { b: ['a'] } }, 'a', 'b', name, topics).closed).toEqual([{ from: 'a', to: 'b', why: 'Su permiso venció.' }]);
  });
});
