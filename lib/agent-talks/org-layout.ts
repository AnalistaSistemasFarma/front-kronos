import { areKin, bossOf, lineKey, teamOf, type OrgAgent, type OrgDraft } from './org-view';

/** Places every card of the chart and draws the lines through the free space between them. Pure numbers: no React and no page. */

const CARD_WIDTH = 208;
const CARD_HEIGHT = 80;
const GAP = 48;
const INDENT = 56;
const COLUMNS = 4;

type Point = [number, number];
type Rect = [number, number, number, number];
export interface Box { x: number; y: number; w: number; h: number; kind: 'card' | 'pack'; /** Under the second level: its rail leaves on the left. */ deep?: boolean; members?: string[] }
export interface Heading { text: string; count: number; x: number; y: number; zone?: boolean; area?: string; closed?: boolean; w?: number }
export interface Placement {
  boxes: Record<string, Box>;
  headings: Heading[];
  /** Where the button that hides a team goes. */
  folds: Array<{ code: string; x: number; y: number }>;
  links: Array<{ boss: string; agent: string; path: string }>;
  dots: Array<{ boss: string; agent: string; x: number; y: number }>;
  /** The box that stands for an agent: its own, or the closed team or area that holds it. */
  seat: (code: string) => string | null;
  width: number;
  height: number;
}
export interface RoutedLine { a: string; b: string; key: string; path: string; at: Point }

export const NO_AREA = 'Sin área registrada';
export const teamKey = (code: string) => `team:${code}`;
export const areaKey = (name: string) => `area:${name}`;
const areaOf = (agent: OrgAgent | undefined) => agent?.area || NO_AREA;

export function place(agents: OrgAgent[], draft: OrgDraft, closed: ReadonlySet<string>): Placement {
  const codes = agents.map((a) => a.code);
  const byCode = new Map(agents.map((a) => [a.code, a]));
  const team = (code: string) => teamOf(draft, codes, code);
  const shown = (code: string) => (closed.has(teamKey(code)) ? [] : team(code));
  const boxes: Record<string, Box> = {};
  const headings: Heading[] = [];
  const folds: Placement['folds'] = [];
  const links: Placement['links'] = [];
  const dots: Placement['dots'] = [];
  let width = 0;

  const inTree = new Set(codes.filter((c) => bossOf(draft, c) || team(c).length));
  const roots = codes.filter((c) => inTree.has(c) && !bossOf(draft, c));

  // From the second level down, the cards go one under the other with a rail on the left.
  const stack = (code: string, x: number, y: number): number => {
    boxes[code] = { x, y, w: CARD_WIDTH, h: CARD_HEIGHT, kind: 'card', deep: true };
    width = Math.max(width, x + CARD_WIDTH);
    if (team(code).length) folds.push({ code, x: x + 30, y: y + CARD_HEIGHT });
    const members = shown(code);
    let end = y + CARD_HEIGHT + (members.length ? 22 : 0);
    for (const member of members) {
      const top = end + 22;
      links.push({ boss: code, agent: member, path: `M${x + 14} ${y + CARD_HEIGHT}V${top + CARD_HEIGHT / 2}H${x + INDENT}` });
      dots.push({ boss: code, agent: member, x: x + 35, y: top + CARD_HEIGHT / 2 });
      end = stack(member, x + INDENT, top);
    }
    return end;
  };
  const widthOf = (code: string): number => {
    const members = shown(code);
    return members.length ? INDENT + Math.max(...members.map(widthOf)) : CARD_WIDTH;
  };

  let x = 0;
  let bottom = 0;
  for (const root of roots) {
    const members = shown(root);
    const widths = members.map(widthOf);
    const span = Math.max(CARD_WIDTH, widths.reduce((sum, w) => sum + w + GAP, -GAP));
    const first = x + CARD_WIDTH / 2;
    const middle = members.length ? (first + x + span - widths[widths.length - 1] + CARD_WIDTH / 2) / 2 : first;
    boxes[root] = { x: middle - CARD_WIDTH / 2, y: 0, w: CARD_WIDTH, h: CARD_HEIGHT, kind: 'card' };
    if (team(root).length) folds.push({ code: root, x: middle + CARD_WIDTH / 2 + 4, y: CARD_HEIGHT / 2 - 22 });
    const top = CARD_HEIGHT + 92;
    let end = CARD_HEIGHT;
    let left = x;
    members.forEach((member, i) => {
      const center = left + CARD_WIDTH / 2;
      links.push({ boss: root, agent: member, path: `M${middle} ${CARD_HEIGHT}V${CARD_HEIGHT + 26}H${center}V${top}` });
      dots.push({ boss: root, agent: member, x: center, y: CARD_HEIGHT + 58 });
      end = Math.max(end, stack(member, left, top));
      left += widths[i] + GAP;
    });
    bottom = Math.max(bottom, end);
    x += span + GAP;
    width = Math.max(width, x - GAP);
  }

  // The agents without a boss and without a team go below, by area.
  const loose = codes.filter((c) => !inTree.has(c));
  const areas = [...new Set(loose.map((c) => areaOf(byCode.get(c))))].sort((a, b) => Number(a === NO_AREA) - Number(b === NO_AREA) || a.localeCompare(b, 'es'));
  let y = roots.length ? bottom + 44 : 0;
  if (loose.length) {
    headings.push({ text: 'Sin jefe asignado', count: loose.length, x: 0, y, zone: true });
    y += 30;
  }
  let column = 0;
  let tall = 0;
  for (const area of areas) {
    const members = loose.filter((c) => areaOf(byCode.get(c)) === area);
    const shut = closed.has(areaKey(area));
    const across = shut ? 1 : Math.min(COLUMNS, members.length);
    if (column + across > COLUMNS) { y += tall; column = 0; tall = 0; }
    const left = column * (CARD_WIDTH + GAP);
    const span = across * (CARD_WIDTH + GAP) - GAP;
    headings.push({ text: area, count: members.length, x: left, y, area, closed: shut, w: span });
    if (shut) boxes[areaKey(area)] = { x: left, y: y + 44, w: CARD_WIDTH, h: CARD_HEIGHT, kind: 'pack', members };
    else members.forEach((c, i) => {
      boxes[c] = { x: left + (i % COLUMNS) * (CARD_WIDTH + GAP), y: y + 44 + Math.floor(i / COLUMNS) * (CARD_HEIGHT + 36), w: CARD_WIDTH, h: CARD_HEIGHT, kind: 'card' };
    });
    width = Math.max(width, left + span);
    column += across;
    tall = Math.max(tall, 48 + (shut ? 1 : Math.ceil(members.length / COLUMNS)) * (CARD_HEIGHT + 36));
  }

  const seat = (code: string): string | null => {
    if (boxes[code]) return code;
    const area = areaKey(areaOf(byCode.get(code)));
    if (!inTree.has(code)) return boxes[area] ? area : null;
    const seen = new Set<string>();
    for (let boss = bossOf(draft, code); boss && !seen.has(boss); boss = bossOf(draft, boss)) {
      if (boxes[boss]) return boss;
      seen.add(boss);
    }
    return null;
  };
  return { boxes, headings, folds, links, dots, seat, width, height: Math.max(loose.length ? y + tall - 36 : 0, bottom) };
}

// ── Lines without hierarchy ────────────────────────────────────────────────

interface Port { x: number; y: number; nextX: number; nextY: number; horizontal: boolean }
const sorted = (values: Iterable<number>) => [...new Set(values)].sort((a, b) => a - b);

export function route(placement: Placement, draft: OrgDraft, codes: string[]): RoutedLine[] {
  const { boxes, headings, dots, folds, width, height, seat } = placement;
  const all = Object.values(boxes);
  const keys = [...new Set(draft.lines.filter((l) => !areKin(draft, l.from, l.to)).map((l) => lineKey(draft, l.from, l.to)))];
  const titles = headings.map((h) => ({ x: h.x, y: h.y, w: Math.min(h.w || 240, (h.text.length + 4) * 8.2), h: h.zone ? 28 : 38 }));
  const walls: Rect[] = [
    ...all.map((b): Rect => [b.x - 7, b.y - 7, b.x + b.w + 7, b.y + b.h + 7]),
    ...titles.map((t): Rect => [t.x - 4, t.y, t.x + t.w, t.y + t.h]),
    ...dots.map((o): Rect => [o.x - 18, o.y - 18, o.x + 18, o.y + 18]),
    ...folds.map((f): Rect => [f.x, f.y, f.x + 96, f.y + 44]),
  ];
  const lanesX = [-22, -12, width + 12, width + 22, width + 32, ...all.flatMap((b) => [12, 24, 36].flatMap((o) => [b.x - o, b.x + b.w + o]))];
  const lanesY = [-14, height + 14, height + 24, ...all.flatMap((b) => [b.y + b.h + 12, b.y + b.h + 22, b.y - 12])];
  const used: Array<[Point, Point]> = [];
  const lines: RoutedLine[] = [];
  const taken: Record<string, number> = {};

  const portsOf = (code: string): Port[] => {
    const box = boxes[code];
    const turn = taken[code] ?? 0;
    const shift = [0, -18, 18, -9, 9, -27, 27][turn % 7];
    const middle = box.y + box.h / 2 + shift;
    const ports: Port[] = [
      { x: box.x, y: middle, nextX: box.x - 12, nextY: middle, horizontal: true },
      { x: box.x + box.w, y: middle, nextX: box.x + box.w + 12, nextY: middle, horizontal: true },
    ];
    if (!box.deep && !teamOf(draft, codes, code).length && !bossOf(draft, code)) {
      const center = box.x + box.w / 2 + [0, -30, 30, -60, 60][turn % 5];
      ports.push({ x: center, y: box.y + box.h, nextX: center, nextY: box.y + box.h + 12, horizontal: false });
    }
    return ports;
  };

  for (const key of keys) {
    const [a, b] = key.split('|');
    const [seatA, seatB] = [seat(a), seat(b)];
    if (!seatA || !seatB || seatA === seatB) continue;
    const [from, to] = [portsOf(seatA), portsOf(seatB)];
    const ends = [...from, ...to];
    const path = search(sorted([...lanesX, ...ends.map((p) => p.nextX)]), sorted([...lanesY, ...ends.map((p) => p.nextY)]), from, to, walls, used);
    if (!path) continue;
    for (let i = 1; i < path.length; i++) used.push([path[i - 1], path[i]]);
    taken[seatA] = (taken[seatA] ?? 0) + 1;
    taken[seatB] = (taken[seatB] ?? 0) + 1;
    lines.push({ a, b, key, path: rounded(path), at: chipSpot(path, [...all, ...titles], [...dots.map((o): Point => [o.x, o.y]), ...lines.map((l) => l.at)]) });
  }
  return lines;
}

/** The button of a line goes near the middle of a long part, away from the cards, the headings and the other buttons. */
function chipSpot(path: Point[], boxes: Array<Pick<Box, 'x' | 'y' | 'w' | 'h'>>, others: Point[]): Point {
  let best = -Infinity;
  let at: Point = path[0];
  for (let i = 1; i < path.length; i++) {
    const [p, q] = [path[i - 1], path[i]];
    const length = Math.abs(q[0] - p[0]) + Math.abs(q[1] - p[1]);
    for (const part of [0.5, 0.35, 0.65, 0.2, 0.8]) {
      const spot: Point = [p[0] + (q[0] - p[0]) * part, p[1] + (q[1] - p[1]) * part];
      const near = others.filter((o) => Math.hypot(o[0] - spot[0], o[1] - spot[1]) < 46).length;
      const over = boxes.filter((b) => spot[0] > b.x - 18 && spot[0] < b.x + b.w + 18 && spot[1] > b.y - 18 && spot[1] < b.y + b.h + 18).length;
      const value = Math.min(length, 160) - Math.abs(part - 0.5) * 20 - near * 400 - over * 90;
      if (value > best) { best = value; at = spot; }
    }
  }
  return at;
}

const overlap = (a1: number, a2: number, b1: number, b2: number) => Math.min(Math.max(a1, a2), Math.max(b1, b2)) - Math.max(Math.min(a1, a2), Math.min(b1, b2));

/** Two lines on the same track cost a lot. A crossing costs a little. */
function costOf(x1: number, y1: number, x2: number, y2: number, used: Array<[Point, Point]>): number {
  const vertical = x1 === x2;
  let cost = 0;
  for (const [p, q] of used) {
    const usedVertical = p[0] === q[0];
    if (usedVertical === vertical) {
      const distance = vertical ? Math.abs(p[0] - x1) : Math.abs(p[1] - y1);
      if (distance < 8 && (vertical ? overlap(p[1], q[1], y1, y2) : overlap(p[0], q[0], x1, x2)) > 1) cost += 600;
    } else {
      const [h1, h2, hy] = vertical ? [p[0], q[0], p[1]] : [x1, x2, y1];
      const [vx, v1, v2] = vertical ? [x1, y1, y2] : [p[0], p[1], q[1]];
      if (vx > Math.min(h1, h2) && vx <= Math.max(h1, h2) && hy > Math.min(v1, v2) && hy <= Math.max(v1, v2)) cost += 40;
    }
  }
  return cost;
}

/** The cheapest path (Dijkstra) over the lanes. Each place has two states, horizontal or vertical, because a turn also has a cost. */
function search(xs: number[], ys: number[], from: Port[], to: Port[], walls: Rect[], used: Array<[Point, Point]>): Point[] | null {
  const hits = (x1: number, y1: number, x2: number, y2: number) => {
    const [left, right, top, bottom] = [Math.min(x1, x2), Math.max(x1, x2), Math.min(y1, y2), Math.max(y1, y2)];
    return walls.some((w) => right > w[0] && left < w[2] && bottom > w[1] && top < w[3]);
  };
  const columns = xs.length;
  const size = columns * ys.length * 2;
  const distance = new Float64Array(size).fill(Infinity);
  const previous = new Int32Array(size).fill(-1);
  const done = new Uint8Array(size);
  const node = (i: number, j: number, horizontal: number) => (j * columns + i) * 2 + horizontal;
  const portNode = (p: Port) => node(xs.indexOf(p.nextX), ys.indexOf(p.nextY), p.horizontal ? 1 : 0);
  const pointOf = (n: number): Point => [xs[(n >> 1) % columns], ys[Math.floor((n >> 1) / columns)]];

  const heap: Array<[number, number]> = [];
  const swap = (i: number, j: number) => { [heap[i], heap[j]] = [heap[j], heap[i]]; };
  const push = (cost: number, n: number) => {
    heap.push([cost, n]);
    for (let i = heap.length - 1; i > 0;) {
      const parent = (i - 1) >> 1;
      if (heap[parent][0] <= heap[i][0]) break;
      swap(parent, i);
      i = parent;
    }
  };
  const pop = (): [number, number] => {
    const top = heap[0];
    const last = heap.pop() as [number, number];
    if (heap.length) {
      heap[0] = last;
      for (let i = 0; ;) {
        let child = 2 * i + 1;
        if (child >= heap.length) break;
        if (child + 1 < heap.length && heap[child + 1][0] < heap[child][0]) child++;
        if (heap[i][0] <= heap[child][0]) break;
        swap(i, child);
        i = child;
      }
    }
    return top;
  };

  const ends = new Map(to.map((p) => [portNode(p), p]));
  for (const p of from) { distance[portNode(p)] = 0; push(0, portNode(p)); }

  while (heap.length) {
    const [cost, n] = pop();
    if (done[n]) continue;
    done[n] = 1;
    const end = ends.get(n);
    if (end) {
      const points: Point[] = [];
      for (let at = n; at >= 0; at = previous[at]) points.unshift(pointOf(at));
      const start = from.find((p) => p.nextX === points[0][0] && p.nextY === points[0][1]) ?? from[0];
      return simplify([[start.x, start.y], ...points, [end.x, end.y]]);
    }
    const horizontal = n % 2;
    const i = (n >> 1) % columns;
    const j = Math.floor((n >> 1) / columns);
    const relax = (m: number, value: number) => {
      if (done[m] || value >= distance[m]) return;
      distance[m] = value;
      previous[m] = n;
      push(value, m);
    };
    relax(node(i, j, 1 - horizontal), cost + 30);
    for (const step of [-1, 1]) {
      const [a, b] = horizontal ? [i + step, j] : [i, j + step];
      if (a < 0 || b < 0 || a >= columns || b >= ys.length || hits(xs[i], ys[j], xs[a], ys[b])) continue;
      relax(node(a, b, horizontal), cost + Math.abs(xs[a] - xs[i]) + Math.abs(ys[b] - ys[j]) + costOf(xs[i], ys[j], xs[a], ys[b], used));
    }
  }
  return null;
}

/** Repeated points go first. Then a point in the middle of a straight part is not needed. */
function simplify(points: Point[]): Point[] {
  const single = points.filter((p, i) => i === 0 || p[0] !== points[i - 1][0] || p[1] !== points[i - 1][1]);
  return single.filter((p, i) => {
    if (i === 0 || i === single.length - 1) return true;
    const [before, after] = [single[i - 1], single[i + 1]];
    return !((before[0] === p[0] && p[0] === after[0]) || (before[1] === p[1] && p[1] === after[1]));
  });
}

function rounded(points: Point[]): string {
  let path = `M${points[0]}`;
  for (let i = 1; i < points.length - 1; i++) {
    const [a, b, c] = [points[i - 1], points[i], points[i + 1]];
    const radius = Math.min(8, Math.hypot(b[0] - a[0], b[1] - a[1]) / 2, Math.hypot(c[0] - b[0], c[1] - b[1]) / 2);
    const toward = (p: Point, q: Point): Point => {
      const length = Math.hypot(q[0] - p[0], q[1] - p[1]) || 1;
      return [p[0] + ((q[0] - p[0]) * radius) / length, p[1] + ((q[1] - p[1]) * radius) / length];
    };
    path += `L${toward(b, a)}Q${b} ${toward(b, c)}`;
  }
  return `${path}L${points[points.length - 1]}`;
}
