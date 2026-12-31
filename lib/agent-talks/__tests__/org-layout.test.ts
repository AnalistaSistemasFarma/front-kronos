import { describe, expect, it } from 'vitest';
import { areaKey, fitsTogether, holdersOf, isClean, NO_AREA, place, placeAround, route, teamKey, type Placement, type RoutedLine } from '../org-layout';
import { linesOf, type OrgAgent, type OrgDraft, type OrgLine } from '../org-view';

const agent = (code: string, area: string | null = null): OrgAgent => ({ code, name: code, avatarUrl: null, avatarVersion: null, area, operator: null, connected: true, canReceive: true, blocked: false, companies: [], allCompanies: false });
const line = (from: string, to: string): OrgLine => ({ from, to, allTopics: true, topics: [], maxPerDay: 20, endsAt: null });
const none = new Set<string>();

const agents = [agent('top'), ...['a', 'b', 'c'].map((c) => agent(c)), ...['d', 'e'].map((c) => agent(c)), ...Array.from({ length: 12 }, (_, i) => agent(`s${i}`, i < 6 ? 'Compras' : null))];
const draft: OrgDraft = { bosses: { a: 'top', b: 'top', c: 'top', d: 'a', e: 'd' }, lines: [line('top', 'a'), line('b', 'c'), line('s1', 'e'), line('s7', 's2')] };

function overlaps({ boxes }: Placement): string[] {
  const all = Object.entries(boxes);
  return all.flatMap(([k, p], i) => all.slice(i + 1).filter(([, q]) => p.x < q.x + q.w && q.x < p.x + p.w && p.y < q.y + q.h && q.y < p.y + p.h).map(([l]) => `${k}/${l}`));
}

describe('place', () => {
  it('gives every agent its own place', () => {
    const placed = place(agents, draft, none);
    expect(Object.keys(placed.boxes).sort()).toEqual(agents.map((a) => a.code).sort());
    expect(overlaps(placed)).toEqual([]);
    for (const b of Object.values(placed.boxes)) {
      expect(b.x).toBeGreaterThanOrEqual(0);
      expect(b.x + b.w).toBeLessThanOrEqual(placed.width);
      expect(b.y + b.h).toBeLessThanOrEqual(placed.height);
    }
  });
  it('works with one agent, with none, and without a hierarchy', () => {
    expect(place([], { bosses: {}, lines: [] }, none)).toMatchObject({ boxes: {}, links: [] });
    expect(Object.keys(place([agent('x')], { bosses: {}, lines: [] }, none).boxes)).toEqual(['x']);
  });
  it('a closed team or area stands for its members', () => {
    const placed = place(agents, draft, new Set([teamKey('a'), areaKey(NO_AREA)]));
    expect(placed.boxes.d).toBeUndefined();
    expect(placed.seat('e')).toBe('a');
    expect(placed.boxes[areaKey(NO_AREA)]?.members).toHaveLength(6);
    expect(placed.seat('s7')).toBe(areaKey(NO_AREA));
    expect(overlaps(placed)).toEqual([]);
  });
});

describe('route', () => {
  const codes = agents.map((a) => a.code);
  const drawn = (d: OrgDraft, keys: string[], closed: ReadonlySet<string> = none) => route(place(agents, d, closed), d, codes, keys);
  /** The cards that a line runs over. */
  const crossed = (lines: RoutedLine[], { boxes }: Placement) => lines.flatMap((l) => l.points.slice(1).flatMap(([x, y], i) => {
    const [p, q] = l.points[i];
    return Object.keys(boxes).filter((k) => {
      const b = boxes[k];
      return Math.max(x, p) > b.x && Math.min(x, p) < b.x + b.w && Math.max(y, q) > b.y && Math.min(y, q) < b.y + b.h;
    });
  }));

  it('draws only the pairs that it gets, and says where the second agent is', () => {
    const [one, ...rest] = drawn(draft, ['s2|s7']);
    expect(rest).toEqual([]);
    expect(one).toMatchObject({ a: 's2', b: 's7', key: 's2|s7' });
    expect(one.path).toMatch(/^M.*L/);
    expect(one.path).not.toContain('NaN');
    expect(['up', 'down', 'left', 'right']).toContain(one.toward);
    expect(drawn(draft, [])).toEqual([]);
  });
  it('the lines of an agent do not cross, run together or pass over a card', () => {
    const placed = place(agents, draft, none);
    for (const keys of [['s0|s1', 's1|s2'], ['s0|s4', 's0|s1'], ['b|s0'], ['e|s1']]) {
      const lines = route(placed, draft, codes, keys);
      expect(lines.map((l) => l.key).sort()).toEqual([...keys].sort());
      expect(isClean(lines.map((l) => l.points), [])).toBe(true);
      expect(crossed(lines, placed)).toEqual([]);
    }
  });
  it('draws all the lines or none: never a tangle with a missing line', () => {
    const star = (count: number) => Array.from({ length: count }, (_, i) => `s0|s${i + 1}`);
    for (let count = 1; count <= 11; count++) expect([0, count]).toContain(drawn(draft, star(count)).length);
    expect(drawn(draft, star(5))).toEqual([]);
  });
  it('one agent with nine lines among 25 agents: no drawing, and the groups hold every partner', () => {
    const many = Array.from({ length: 25 }, (_, i) => agent(`m${i}`, `Area ${i % 6}`));
    const partners = many.slice(1, 10).map((a) => a.code);
    const star: OrgDraft = { bosses: {}, lines: partners.map((c, i) => (i % 2 ? line('m0', c) : line(c, 'm0'))) };
    expect(linesOf(star, 'm0')).toHaveLength(9);
    expect(route(place(many, star, none), star, many.map((a) => a.code), linesOf(star, 'm0'))).toEqual([]);
    const around = placeAround('m0', [{ text: 'One', codes: partners.slice(0, 5) }, { text: 'Two', codes: partners.slice(5) }, { text: 'Empty', codes: [] }]);
    expect(Object.keys(around.boxes).sort()).toEqual(['m0', ...partners].sort());
    expect(overlaps(around)).toEqual([]);
    expect(around.headings.map((h) => [h.text, h.count])).toEqual([['One', 5], ['Two', 4]]);
    expect(fitsTogether(around, ['m0', ...partners])).toBe(true);
  });
  it('draws no line inside a closed team', () => {
    expect(drawn(draft, ['d|e'], new Set([teamKey('a')]))).toEqual([]);
  });
});

describe('isClean', () => {
  it('refuses a crossing, two lines that look like one, and a line over the hierarchy', () => {
    const flat = (y: number): Array<[number, number]> => [[0, y], [100, y]];
    expect(isClean([flat(0), flat(40)], [])).toBe(true);
    expect(isClean([flat(0), flat(5)], [])).toBe(false);
    expect(isClean([flat(0), [[50, -20], [50, 20]]], [])).toBe(false);
    expect(isClean([flat(0)], [[[20, 3], [80, 3]]])).toBe(false);
  });
});

describe('what a selection needs to be on screen', () => {
  it('knows the area and every team that can hide an agent', () => {
    expect(holdersOf(agents, draft, 'e')).toEqual([areaKey(NO_AREA), teamKey('d'), teamKey('a'), teamKey('top')]);
    expect(holdersOf(agents, draft, 's0')).toEqual([areaKey('Compras')]);
  });
  it('knows when two agents are too far apart to read', () => {
    const wide = Array.from({ length: 12 }, (_, i) => agent(`w${i}`));
    const bosses = Object.fromEntries(wide.slice(1).map((a) => [a.code, 'w0']));
    const placed = place(wide, { bosses, lines: [] }, none);
    expect(fitsTogether(placed, ['w1', 'w2'])).toBe(true);
    expect(fitsTogether(placed, ['w1', 'w11'])).toBe(false);
  });
});
