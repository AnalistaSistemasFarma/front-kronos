import { describe, expect, it } from 'vitest';
import { APART, areApart, areaKey, arrowed, END_APART, END_RUN, fitsTogether, hasEndRuns, holdersOf, isClean, NO_AREA, place, placeAround, route, sharedSides, teamKey, type Placement, type RoutedLine } from '../org-layout';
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
  it('every drawn line has room for a whole arrowhead at both ends, on every side of a card', () => {
    const placed = place(agents, draft, none);
    const pairs = agents.flatMap((p, i) => agents.slice(i + 1).map((q) => `${p.code}|${q.code}`));
    // Few cases: the build machine is many times slower than a laptop.
    const stars = agents.map((p) => agents.filter((q) => q !== p).slice(0, 2).map((q) => `${p.code}|${q.code}`));
    const sides = new Set<string>();
    let drawnLines = 0;
    for (const l of [...pairs.map((k) => [k]), ...stars].flatMap((keys) => route(placed, draft, codes, keys))) {
      drawnLines++;
      const last = l.points.length - 1;
      for (const [end, next, code] of [[0, 1, l.a], [last, last - 1, l.b]] as const) {
        const [[x, y], [nx, ny], box] = [l.points[end], l.points[next], placed.boxes[code]];
        const side = x === box.x ? 'left' : x === box.x + box.w ? 'right' : y === box.y + box.h ? 'bottom' : 'none';
        sides.add(side);
        // Straight out of its side, and long enough.
        expect(side === 'bottom' ? [nx, ny - y] : [side === 'left' ? x - nx : nx - x, ny]).toEqual(side === 'bottom' ? [x, expect.any(Number)] : [expect.any(Number), y]);
        expect(side === 'bottom' ? ny - y : side === 'left' ? x - nx : nx - x).toBeGreaterThanOrEqual(last === 1 ? 2 * END_RUN : END_RUN);
      }
    }
    expect(drawnLines).toBeGreaterThan(100);
    expect([...sides].sort()).toEqual(['bottom', 'left', 'right']);
  });
  it('the lines of an agent leave from different sides, and two on the same side have a clear space', () => {
    const placed = place(agents, draft, none);
    // A neighbour on each side, and one more agent below: each line has its own side.
    for (const keys of [['s0|s1', 's1|s2'], ['s0|s1', 's1|s2', 's1|s5']]) {
      const lines = route(placed, draft, codes, keys);
      expect(lines).toHaveLength(keys.length);
      expect(sharedSides(lines.map((l) => l.points))).toBe(0);
    }
    let shared = 0;
    for (const [i, p] of agents.entries()) for (const [from, count] of i % 6 ? [[0, 2]] : [[0, 2], [0, 3]]) {
      const paths = route(placed, draft, codes, agents.filter((q) => q !== p).slice(from, from + count).map((q) => `${p.code}|${q.code}`)).map((l) => l.points);
      expect(areApart(paths)).toBe(true);
      const { x, y, w, h } = placed.boxes[p.code];
      const ends = paths.map((points) => (points[0][0] >= x && points[0][0] <= x + w && points[0][1] >= y && points[0][1] <= y + h ? points : [...points].reverse()));
      ends.forEach((one, i) => ends.slice(i + 1).forEach((other) => {
        const along = one[0][0] === other[0][0] && [x, x + w].includes(one[0][0]) ? 0 : one[0][1] === other[0][1] && one[0][1] === y + h ? 1 : null;
        if (along === null) return;
        shared++;
        expect(Math.abs(one[0][1 - along] - other[0][1 - along])).toBeGreaterThanOrEqual(24);
        expect(Math.abs(one[1][along] - other[1][along])).toBeGreaterThanOrEqual(20);
      }));
    }
    expect(shared).toBeGreaterThan(0);
  });
  it('refuses two ends, or two first corners, that are too near on one side', () => {
    const path = (y: number, x: number): Array<[number, number]> => [[0, y], [x, y], [x, 200 + 2 * y], [300, 200 + 2 * y]];
    expect(areApart([path(0, END_RUN), path(END_APART, END_RUN + APART)])).toBe(true);
    expect(areApart([path(0, END_RUN), path(END_APART - 1, END_RUN + APART)])).toBe(false);
    expect(areApart([path(0, END_RUN), path(END_APART, END_RUN + APART - 1)])).toBe(false);
    // Another card in the same column.
    expect(areApart([path(0, END_RUN), path(146, END_RUN)])).toBe(true);
  });
  it('refuses a line with a corner under the arrowhead', () => {
    expect(hasEndRuns([[0, 0], [END_RUN, 0], [END_RUN, 90], [200, 90]])).toBe(true);
    expect(hasEndRuns([[0, 0], [14, 0], [14, 90], [200, 90]])).toBe(false);
    expect(hasEndRuns([[0, 0], [150, 0], [150, 90], [150 + END_RUN - 1, 90]])).toBe(false);
    expect(hasEndRuns([[0, 0], [2 * END_RUN - 1, 0]])).toBe(false);
  });
  it('the line stops at the base of the head, and the tip stops before the card, in one and in both directions', () => {
    const points: Array<[number, number]> = [[0, 0], [60, 0], [60, 90]];
    expect(arrowed(points, false, true)).toEqual({ path: 'M0,0L52,0Q60,0 60,8L60,77.5', heads: ['M60,87L65,77L55,77Z'] });
    expect(arrowed(points, true, true).heads).toEqual(['M3,0L13,5L13,-5Z', 'M60,87L65,77L55,77Z']);
    expect(arrowed(points, true, true).path).toMatch(/^M12.5,0L/);
    expect(arrowed(points, false, false).heads).toEqual([]);
  });
  it('draws no line inside a closed team', () => {
    expect(drawn(draft, ['d|e'], new Set([teamKey('a')]))).toEqual([]);
  });
});

describe('isClean', () => {
  it('refuses a crossing, two lines that look like one, and a line over the hierarchy', () => {
    const flat = (y: number): Array<[number, number]> => [[0, y], [100, y]];
    expect(isClean([flat(0), flat(40)], [])).toBe(true);
    expect(isClean([flat(0), flat(APART - 1)], [])).toBe(false);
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
