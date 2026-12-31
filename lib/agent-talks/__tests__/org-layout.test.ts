import { describe, expect, it } from 'vitest';
import { areaKey, NO_AREA, place, route, teamKey, type Placement } from '../org-layout';
import type { OrgAgent, OrgDraft, OrgLine } from '../org-view';

const agent = (code: string, area: string | null = null): OrgAgent => ({ code, name: code, avatarUrl: null, avatarVersion: null, area, operator: null, connected: true, canReceive: true, blocked: false });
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
  it('draws each pair once, and leaves the line between a boss and its team to the hierarchy', () => {
    const codes = agents.map((a) => a.code);
    const both = { ...draft, lines: [...draft.lines, line('c', 'b')] };
    const lines = route(place(agents, both, none), both, codes);
    expect(lines.map((l) => l.key).sort()).toEqual(['b|c', 'e|s1', 's2|s7']);
    expect(lines.every((l) => /^M.*L/.test(l.path) && !l.path.includes('NaN'))).toBe(true);
  });
  it('draws no line inside a closed team', () => {
    const inside = { ...draft, lines: [line('d', 'top'), line('a', 'e')] };
    const closed = new Set([teamKey('a')]);
    expect(route(place(agents, inside, closed), inside, agents.map((a) => a.code)).map((l) => l.key)).toEqual(['d|top']);
  });
});
