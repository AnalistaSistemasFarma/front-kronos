import { bossOf, teamOf, type OrgAgent, type OrgDraft } from './org-view';

/** Places every card of the chart and draws the lines through the free space between them. Pure numbers: no React and no page. */

const CARD_WIDTH = 208;
const CARD_HEIGHT = 104;
const GAP = 72;
const ROW_GAP = 42;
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
  dots: Array<{ boss: string; agent: string; x: number; y: number; /** On a horizontal part, with the agent on the right. */ flat?: boolean }>;
  /** The box that stands for an agent: its own, or the closed team or area that holds it. */
  seat: (code: string) => string | null;
  width: number;
  height: number;
}
export type Way = 'up' | 'down' | 'left' | 'right';
/** `path`: from card to card, for the pointer. The eye sees `arrowed(points)`. */
export interface RoutedLine { a: string; b: string; key: string; path: string; points: Point[]; at: Point; /** Where `b` is from the button of the line. */ toward: Way }

export const NO_AREA = 'Sin área registrada';
export const teamKey = (code: string) => `team:${code}`;
export const areaKey = (name: string) => `area:${name}`;
const areaOf = (agent: OrgAgent | undefined) => agent?.area || NO_AREA;
/** The area and the teams that hide an agent when they are closed. */
export function holdersOf(agents: OrgAgent[], draft: OrgDraft, code: string): string[] {
  const teams = new Set<string>();
  for (let boss = bossOf(draft, code); boss && !teams.has(teamKey(boss)); boss = bossOf(draft, boss)) teams.add(teamKey(boss));
  return [areaKey(areaOf(agents.find((a) => a.code === code))), ...teams];
}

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
      dots.push({ boss: code, agent: member, x: x + 35, y: top + CARD_HEIGHT / 2, flat: true });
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
      boxes[c] = { x: left + (i % COLUMNS) * (CARD_WIDTH + GAP), y: y + 44 + Math.floor(i / COLUMNS) * (CARD_HEIGHT + ROW_GAP), w: CARD_WIDTH, h: CARD_HEIGHT, kind: 'card' };
    });
    width = Math.max(width, left + span);
    column += across;
    tall = Math.max(tall, 48 + (shut ? 1 : Math.ceil(members.length / COLUMNS)) * (CARD_HEIGHT + ROW_GAP));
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
  return { boxes, headings, folds, links, dots, seat, width, height: Math.max(loose.length ? y + tall - ROW_GAP : 0, bottom) };
}

/** Only one agent and the ones it talks with, in groups with a title: for the lines that the chart cannot draw in a clear way. */
export function placeAround(center: string, groups: Array<{ text: string; codes: string[] }>): Placement {
  const boxes: Record<string, Box> = { [center]: { x: 0, y: 0, w: CARD_WIDTH, h: CARD_HEIGHT, kind: 'card' } };
  const headings: Heading[] = [];
  let y = CARD_HEIGHT + 28;
  let across = 1;
  for (const { text, codes } of groups) {
    if (!codes.length) continue;
    headings.push({ text, count: codes.length, x: 0, y, zone: true });
    codes.forEach((c, i) => { boxes[c] = { x: (i % COLUMNS) * (CARD_WIDTH + 20), y: y + 32 + Math.floor(i / COLUMNS) * (CARD_HEIGHT + 16), w: CARD_WIDTH, h: CARD_HEIGHT, kind: 'card' }; });
    y += 32 + Math.ceil(codes.length / COLUMNS) * (CARD_HEIGHT + 16) + 12;
    across = Math.max(across, Math.min(COLUMNS, codes.length));
  }
  return { boxes, headings, folds: [], links: [], dots: [], seat: (code) => (boxes[code] ? code : null), width: Math.max(420, across * (CARD_WIDTH + 20) - 20), height: y - 28 };
}

/** The chart shows these agents together at a size that a person can read. */
export function fitsTogether(placement: Placement, codes: Iterable<string>): boolean {
  const seats = [...codes].flatMap((c) => { const seat = placement.seat(c); return seat ? [placement.boxes[seat]] : []; });
  const span = (from: (b: Box) => number, to: (b: Box) => number) => Math.max(...seats.map(to)) - Math.min(...seats.map(from));
  return !seats.length || (span((b) => b.x, (b) => b.x + b.w) <= 1240 && span((b) => b.y, (b) => b.y + b.h) <= 780);
}

// ── Lines without hierarchy ────────────────────────────────────────────────

/** With more lines the drawing stops being readable, and the cards already say who asks whom. */
const MAX_DRAWN = 4;
/** Clean drawings to compare: more of them take time and change little. */
const ENOUGH = 6;
/** A line closer than this to the hierarchy looks like a part of it. */
const RAIL_APART = 12;
/** Two lines closer than this look like one. */
export const APART = 20;
/** The same for two ends on one side of a card, where each one can have an arrowhead. */
export const END_APART = 24;
const CORNER = 8;
/** The arrowhead: the same length and width everywhere. Its tip ends before the border of the card. */
const HEAD = 10;
const TIP_GAP = 3;
/** The straight part of a line next to a card: the head, 8 px of line that the eye can follow, and then the corner. */
export const END_RUN = TIP_GAP + HEAD + 8 + CORNER + 1;

type Side = 'left' | 'right' | 'bottom';
interface Port { x: number; y: number; nextX: number; nextY: number; horizontal: boolean; side: Side; offset: number }
type Track = [Point, Point];
const sorted = (values: Iterable<number>) => [...new Set(values)].sort((a, b) => a - b);
const tracksOf = (points: Point[]) => points.slice(1).map((p, i): Track => [points[i], p]);
function pointsOf(path: string): Point[] {
  const points: Point[] = [];
  for (const part of path.split(/(?=[MVH])/)) {
    const [one, two] = part.slice(1).split(' ').map(Number);
    const last = points[points.length - 1];
    points.push(part[0] === 'M' ? [one, two] : part[0] === 'V' ? [last[0], one] : [one, last[1]]);
  }
  return points;
}

/**
 * Draws these pairs, all of them or none: a drawing with a tangle, or with a line that is missing, says less than the cards.
 * The first line takes the best way, so each order gives another drawing: the best one has the fewest lines on a shared side, and then the shortest lines.
 */
export function route(placement: Placement, draft: OrgDraft, codes: string[], keys: string[]): RoutedLine[] {
  if (!keys.length || keys.length > MAX_DRAWN) return [];
  const rails = placement.links.flatMap((l) => tracksOf(pointsOf(l.path)));
  let best: RoutedLine[] = [];
  let least = Infinity;
  let clean = 0;
  for (const order of ordersOf(keys)) {
    const lines = draw(placement, draft, codes, order, rails);
    const paths = lines.map((l) => l.points);
    if (lines.length < keys.length || !paths.every(hasEndRuns) || !areApart(paths) || !isClean(paths, rails)) continue;
    const value = sharedSides(paths) * 1e6 + paths.reduce((sum, path) => sum + tracksOf(path).reduce((all, [p, q]) => all + 30 + distanceOf(p, q), 0), 0);
    if (value < least) { least = value; best = lines; }
    if (++clean === ENOUGH) break;
  }
  return best;
}

const distanceOf = (p: Point, q: Point) => Math.hypot(p[0] - q[0], p[1] - q[1]);
/** For each two ends on the same side of a card: the space between them, and between the first corners of the two lines. */
function pairsOnOneSide(paths: Point[][]): Array<{ ends: number; corners: number }> {
  const ends = paths.map((path) => [[path[0], path[1]], [path[path.length - 1], path[path.length - 2]]]);
  return ends.flatMap((mine, i) => ends.slice(i + 1).flatMap((others) => mine.flatMap(([p, pn]) => others.flatMap(([q, qn]) => {
    // Along the line, and along the side of the card.
    const [along, side, size] = p[1] === pn[1] ? [0, 1, CARD_HEIGHT] : [1, 0, CARD_WIDTH];
    const together = pn[side] === p[side] && qn[side] === q[side] && p[along] === q[along] && Math.sign(pn[along] - p[along]) === Math.sign(qn[along] - q[along]) && Math.abs(p[side] - q[side]) < size;
    return together ? [{ ends: Math.abs(p[side] - q[side]), corners: Math.abs(pn[along] - qn[along]) }] : [];
  }))));
}
export const sharedSides = (paths: Point[][]) => pairsOnOneSide(paths).length;
/** Two lines on the same side of a card have a clear space between their ends and between their first corners. */
export const areApart = (paths: Point[][]) => pairsOnOneSide(paths).every((p) => p.ends >= END_APART && p.corners >= APART);

const ordersOf = (keys: string[]): string[][] => (keys.length < 2 ? [keys] : keys.flatMap((k, i) => ordersOf([...keys.slice(0, i), ...keys.slice(i + 1)]).map((rest) => [k, ...rest])));

/** Both ends have room for a whole arrowhead before the first corner. */
export function hasEndRuns(points: Point[]): boolean {
  const length = (i: number) => Math.hypot(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1]);
  return points.length > 1 && (points.length === 2 ? length(1) >= 2 * END_RUN : length(1) >= END_RUN && length(points.length - 1) >= END_RUN);
}

/** No two lines cross or run together, and no line runs over the hierarchy. */
export function isClean(paths: Point[][], rails: Track[]): boolean {
  return paths.every((path, i) => tracksOf(path).every(([p, q]) => {
    const meets = (others: Track[], apart: number) => others.map(([r, t]) => meet(p[0], p[1], q[0], q[1], r, t, apart));
    return !meets(rails, RAIL_APART).includes('same') && !paths.slice(i + 1).some((other) => meets(tracksOf(other), APART).some(Boolean));
  }));
}

function draw(placement: Placement, draft: OrgDraft, codes: string[], keys: string[], rails: Track[]): RoutedLine[] {
  const { boxes, headings, dots, folds, width, height, seat } = placement;
  const all = Object.values(boxes);
  const titles = headings.map((h) => ({ x: h.x, y: h.y, w: Math.min(h.w || 240, (h.text.length + 4) * 8.2), h: h.zone ? 28 : 38 }));
  const walls: Rect[] = [
    ...all.map((b): Rect => [b.x - 7, b.y - 7, b.x + b.w + 7, b.y + b.h + 7]),
    ...titles.map((t): Rect => [t.x - 4, t.y, t.x + t.w, t.y + t.h]),
    ...dots.map((o): Rect => [o.x - 18, o.y - 18, o.x + 18, o.y + 18]),
    ...folds.map((f): Rect => [f.x, f.y, f.x + 96, f.y + 44]),
  ];
  const lanesX = [-28, -14, width + 14, width + 28, width + 42, ...all.flatMap((b) => [14, END_RUN, END_RUN + APART].flatMap((o) => [b.x - o, b.x + b.w + o]))];
  const lanesY = [-14, height + 14, height + 28, ...all.flatMap((b) => [b.y + b.h + 14, b.y + b.h + END_RUN, b.y - 14])];
  const used: Track[] = [];
  const lines: RoutedLine[] = [];
  /** The ends that each card already has. */
  const taken: Record<string, Port[]> = {};

  /** `share`: also the sides that already have a line. */
  const portsOf = (code: string, share: boolean): Port[] => {
    const box = boxes[code];
    const mine = taken[code] ?? [];
    const sides: Side[] = box.deep || teamOf(draft, codes, code).length || bossOf(draft, code) ? ['left', 'right'] : ['left', 'right', 'bottom'];
    return sides.flatMap((side) => {
      const busy = mine.filter((p) => p.side === side);
      if (busy.length && !share) return [];
      return (busy.length ? [0, -END_APART, END_APART] : [0]).filter((offset) => busy.every((p) => Math.abs(p.offset - offset) >= END_APART)).map((offset): Port => {
        if (side === 'bottom') {
          const [x, y] = [box.x + box.w / 2 + offset, box.y + box.h];
          return { x, y, nextX: x, nextY: y + END_RUN, horizontal: false, side, offset };
        }
        const [x, y, out] = side === 'left' ? [box.x, box.y + box.h / 2 + offset, -1] : [box.x + box.w, box.y + box.h / 2 + offset, 1];
        return { x, y, nextX: x + out * END_RUN, nextY: y, horizontal: true, side, offset };
      });
    });
  };

  for (const key of keys) {
    const [a, b] = key.split('|');
    const [seatA, seatB] = [seat(a), seat(b)];
    if (!seatA || !seatB || seatA === seatB) continue;
    const find = (share: boolean) => {
      const [from, to] = [portsOf(seatA, share), portsOf(seatB, share)];
      const ends = [...from, ...to];
      const points = search(sorted([...lanesX, ...ends.map((p) => p.nextX)]), sorted([...lanesY, ...ends.map((p) => p.nextY)]), from, to, [...walls, ...ends.map(stubOf)], rails, used);
      return points && { points, start: portAt(from, points[0]), end: portAt(to, points[points.length - 1]) };
    };
    // A side of its own first. A shared side only when the free ones give no clean way.
    let found = find(false);
    if (!found || !isClean([...lines.map((l) => l.points), found.points], rails)) found = find(true) ?? found;
    if (!found) continue;
    const { points, start, end } = found;
    used.push(...tracksOf(points));
    (taken[seatA] ??= []).push(start);
    (taken[seatB] ??= []).push(end);
    lines.push({ a, b, key, path: rounded(points), points, ...chipSpot(points, [...all, ...titles], [...dots.map((o): Point => [o.x, o.y]), ...lines.map((l) => l.at)]) });
  }
  return lines;
}

const portAt = (ports: Port[], [x, y]: Point) => ports.find((p) => p.x === x && p.y === y) ?? ports[0];

/** The straight part next to a card belongs to the arrowhead: no line turns on it or goes over it. */
const stubOf = (p: Port): Rect => [Math.min(p.x, p.nextX) - (p.horizontal ? 0 : 1), Math.min(p.y, p.nextY) - (p.horizontal ? 1 : 0), Math.max(p.x, p.nextX) + (p.horizontal ? 0 : 1), Math.max(p.y, p.nextY) + (p.horizontal ? 1 : 0)];

/** The button of a line goes near the middle of a long part, away from the cards, the headings and the other buttons. */
function chipSpot(path: Point[], boxes: Array<Pick<Box, 'x' | 'y' | 'w' | 'h'>>, others: Point[]): Pick<RoutedLine, 'at' | 'toward'> {
  let best = -Infinity;
  let at: Point = path[0];
  let toward: Way = 'right';
  for (let i = 1; i < path.length; i++) {
    const [p, q] = [path[i - 1], path[i]];
    const length = Math.abs(q[0] - p[0]) + Math.abs(q[1] - p[1]);
    for (const part of [0.5, 0.35, 0.65, 0.2, 0.8]) {
      const spot: Point = [p[0] + (q[0] - p[0]) * part, p[1] + (q[1] - p[1]) * part];
      const near = others.filter((o) => Math.hypot(o[0] - spot[0], o[1] - spot[1]) < 46).length;
      const over = boxes.filter((b) => spot[0] > b.x - 18 && spot[0] < b.x + b.w + 18 && spot[1] > b.y - 18 && spot[1] < b.y + b.h + 18).length;
      const value = Math.min(length, 160) - Math.abs(part - 0.5) * 20 - near * 400 - over * 90;
      if (value > best) { best = value; at = spot; toward = p[0] === q[0] ? (q[1] > p[1] ? 'down' : 'up') : q[0] > p[0] ? 'right' : 'left'; }
    }
  }
  return { at, toward };
}

const overlap = (a1: number, a2: number, b1: number, b2: number) => Math.min(Math.max(a1, a2), Math.max(b1, b2)) - Math.max(Math.min(a1, a2), Math.min(b1, b2));

/** How a part of a line meets a used track. */
function meet(x1: number, y1: number, x2: number, y2: number, p: Point, q: Point, apart: number): 'same' | 'cross' | null {
  const vertical = x1 === x2;
  if ((p[0] === q[0]) === vertical) {
    const distance = vertical ? Math.abs(p[0] - x1) : Math.abs(p[1] - y1);
    return distance < apart && (vertical ? overlap(p[1], q[1], y1, y2) : overlap(p[0], q[0], x1, x2)) > 1 ? 'same' : null;
  }
  const [h1, h2, hy] = vertical ? [p[0], q[0], p[1]] : [x1, x2, y1];
  const [vx, v1, v2] = vertical ? [x1, y1, y2] : [p[0], p[1], q[1]];
  return vx >= Math.min(h1, h2) && vx <= Math.max(h1, h2) && hy >= Math.min(v1, v2) && hy <= Math.max(v1, v2) ? 'cross' : null;
}

/** Two lines on the same track cost a lot. A crossing costs less, but more than a detour. */
function costOf(x1: number, y1: number, x2: number, y2: number, rails: Track[], used: Track[]): number {
  let cost = 0;
  for (const [tracks, apart] of [[rails, RAIL_APART], [used, APART]] as const) for (const [p, q] of tracks) cost += { same: 2000, cross: 400, none: 0 }[meet(x1, y1, x2, y2, p, q, apart) ?? 'none'];
  return cost;
}

/** The cheapest path (Dijkstra) over the lanes. Each place has two states, horizontal or vertical, because a turn also has a cost. */
function search(xs: number[], ys: number[], from: Port[], to: Port[], walls: Rect[], rails: Track[], used: Track[]): Point[] | null {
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
      relax(node(a, b, horizontal), cost + Math.abs(xs[a] - xs[i]) + Math.abs(ys[b] - ys[j]) + costOf(xs[i], ys[j], xs[a], ys[b], rails, used));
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
    const radius = Math.min(CORNER, Math.hypot(b[0] - a[0], b[1] - a[1]) / 2, Math.hypot(c[0] - b[0], c[1] - b[1]) / 2);
    const toward = (p: Point, q: Point): Point => {
      const length = Math.hypot(q[0] - p[0], q[1] - p[1]) || 1;
      return [p[0] + ((q[0] - p[0]) * radius) / length, p[1] + ((q[1] - p[1]) * radius) / length];
    };
    path += `L${toward(b, a)}Q${b} ${toward(b, c)}`;
  }
  return `${path}L${points[points.length - 1]}`;
}

/** What the eye sees of a line: the stroke stops at the base of each arrowhead, so a thick line never shows at the sides of the tip. */
export function arrowed(points: Point[], atStart: boolean, atEnd: boolean): { path: string; heads: string[] } {
  const line = [...points];
  const heads: string[] = [];
  const cut = (end: number, next: number) => {
    const [[x, y], [nx, ny]] = [points[end], points[next]];
    const length = Math.hypot(nx - x, ny - y) || 1;
    const [ux, uy] = [(nx - x) / length, (ny - y) / length];
    const at = (along: number, side: number): Point => [x + ux * along - uy * side, y + uy * along + ux * side];
    const base = TIP_GAP + HEAD;
    heads.push(`M${at(TIP_GAP, 0)}L${at(base, HEAD / 2)}L${at(base, -HEAD / 2)}Z`);
    // Half a pixel under the head: without it, a thin gap shows at some sizes.
    line[end] = at(base - 0.5, 0);
  };
  if (atStart) cut(0, 1);
  if (atEnd) cut(points.length - 1, points.length - 2);
  return { path: rounded(line), heads };
}
