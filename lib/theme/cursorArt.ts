/**
 * Drawings of the six cursors (2026-12-30). PURE. Every glyph is drawn here on a 32 x 32 grid; nothing is copied from
 * an operating system. Loaded only when a person chooses a cursor or opens its settings (lib/theme/cursor.ts).
 */
import { BUSY_FRAMES as FRAMES, type CursorSet, type CursorState } from './cursor';

interface Style {
  arrow: keyof typeof ARROWS | 'open' | 'pixel';
  body: string;
  edge: string;
  /** Width of the edge, on each side. */
  ew: number;
  /** Width of the lines. */
  lw: number;
  join: 'miter' | 'round';
  spin: 'arc' | 'dots' | 'dash' | 'blocks';
}
/** Drawing and its hot spot on the 32 x 32 grid. */
type Glyph = [inner: string, x: number, y: number];
type Point = [number, number];

const INK = '#16202e';
const PAPER = '#ffffff';
const STOP = '#c62828';

const LINE: Partial<Record<CursorState, string>> = {
  text: 'M12.5 5.5C15 5.5 16 6.8 16 9V23C16 25.2 15 26.5 12.5 26.5M19.5 5.5C17 5.5 16 6.8 16 9M16 23C16 25.2 17 26.5 19.5 26.5',
  'ew-resize': 'M5 16H27M9.5 11.5L5 16L9.5 20.5M22.5 11.5L27 16L22.5 20.5',
  'ns-resize': 'M16 5V27M11.5 9.5L16 5L20.5 9.5M11.5 22.5L16 27L20.5 22.5',
  'nwse-resize': 'M8 8L24 24M8 14.4V8H14.4M24 17.6V24H17.6',
  'nesw-resize': 'M24 8L8 24M17.6 8H24V14.4M14.4 24H8V17.6',
  move: 'M16 5V27M5 16H27M12.8 8.2L16 5L19.2 8.2M12.8 23.8L16 27L19.2 23.8M8.2 12.8L5 16L8.2 19.2M23.8 12.8L27 16L23.8 19.2',
  crosshair: 'M16 5V13M16 19V27M5 16H13M19 16H27',
};
const ARROWS: Record<'tail' | 'kite' | 'leaf' | 'bold', Glyph> = {
  tail: ['M5 3.5V22.6L10 18.3L13.4 26L17 24.4L13.7 16.9L20.3 16.4Z', 5, 3],
  kite: ['M5.5 4.5L11.4 23.4L14.9 15.3L23 11.8Z', 5, 4],
  leaf: ['M5 4C10.5 5.2 17.5 7.7 23.4 11.2C19.6 12.2 16.8 13.4 15.2 15C13.5 16.7 12.3 19.6 11.4 23.6C7.8 17.6 6 10.4 5 4Z', 5, 3],
  bold: ['M5 3V25L11 19.8L14.4 27.6L19.6 25.3L16.3 17.8L24 17.2Z', 5, 2],
};
const HAND_POINT = {
  parts: '<rect x="10" y="3.5" width="4.6" height="16" rx="2.3"/><rect x="14.2" y="10.6" width="4.4" height="10" rx="2.1"/><rect x="18.2" y="11.6" width="4.2" height="10" rx="2.1"/><rect x="22" y="13" width="3.9" height="9" rx="1.9"/><path d="M10 14.5H25.9V20.5C25.9 25.4 23 28 18.6 28H16.2C13.6 28 11.8 26.8 10.4 24.6L6.3 18.5C5.2 16.7 7.3 14.9 8.8 16.4L10 17.7Z"/>',
  lines: 'M14.5 13.5V17.5M18.5 14V17.8M22.2 15V18.2',
};
const HAND_OPEN = {
  parts: '<rect x="9" y="6.4" width="4.3" height="14" rx="2.1"/><rect x="13" y="4.2" width="4.3" height="15" rx="2.1"/><rect x="17" y="5" width="4.3" height="15" rx="2.1"/><rect x="21" y="7.6" width="4" height="13" rx="2"/><path d="M9 14H25V20.5C25 25.4 22 28 17.8 28H15.6C13 28 11.2 26.8 9.8 24.6L5.6 18.6C4.5 16.8 6.6 15 8.1 16.4L9 17.3Z"/>',
  lines: 'M13.1 9V15.6M17.1 9V15.6M21.1 10.4V15.8',
};
const HAND_FIST = {
  parts: '<rect x="8.4" y="11.4" width="4.6" height="9" rx="2.2"/><rect x="12.6" y="10.2" width="4.6" height="9" rx="2.2"/><rect x="16.8" y="10.6" width="4.6" height="9" rx="2.2"/><rect x="21" y="12" width="4.2" height="9" rx="2.1"/><path d="M8.4 15H25.2V20.8C25.2 25 22.4 27.4 18.2 27.4H15.4C11.2 27.4 8 25.2 7 21.6C6.2 18.8 6.6 17 8.4 16.4Z"/>',
  lines: 'M12.8 13.2V16.8M17 12.8V16.6M21.2 13.6V16.8',
};

const SETS: Record<Exclude<CursorSet, 'original'>, Style> = {
  ink: { arrow: 'tail', body: INK, edge: PAPER, ew: 1.5, lw: 2.2, join: 'miter', spin: 'arc' },
  soft: { arrow: 'kite', body: PAPER, edge: '#334155', ew: 1.4, lw: 2.6, join: 'round', spin: 'dots' },
  accent: { arrow: 'leaf', body: 'accent', edge: PAPER, ew: 1.7, lw: 2.6, join: 'round', spin: 'arc' },
  stroke: { arrow: 'open', body: INK, edge: PAPER, ew: 1.5, lw: 2.3, join: 'round', spin: 'dash' },
  pixel: { arrow: 'pixel', body: PAPER, edge: INK, ew: 1, lw: 2, join: 'miter', spin: 'blocks' },
  signal: { arrow: 'bold', body: '#ffd60a', edge: '#000000', ew: 2, lw: 3.4, join: 'round', spin: 'arc' },
};

const solid = (s: Style, parts: string, detail?: string) =>
  `<g fill="${s.edge}" stroke="${s.edge}" stroke-width="${s.ew * 2}" stroke-linejoin="${s.join}">${parts}</g><g fill="${s.body}">${parts}</g>` +
  (detail ? `<path d="${detail}" stroke="${s.edge}" stroke-width="1.1" stroke-linecap="round" fill="none"/>` : '');
const line = (s: Style, inner: string, color = s.body) =>
  `<g fill="none" stroke-linecap="round" stroke-linejoin="round"><g stroke="${s.edge}" stroke-width="${s.lw + s.ew * 2}">${inner}</g><g stroke="${color}" stroke-width="${s.lw}">${inner}</g></g>`;

function spinner(s: Style, cx: number, cy: number, r: number, frame: number): string {
  const turn = (frame * 360) / FRAMES;
  if (s.spin === 'arc') {
    const c = 2 * Math.PI * r;
    return `<circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="${s.edge}" stroke-width="${s.lw + s.ew * 2 + 0.6}"/>` +
      `<circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="${s.body}" stroke-opacity=".28" stroke-width="${s.lw + 0.6}"/>` +
      `<circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="${s.body}" stroke-width="${s.lw + 0.6}" stroke-linecap="round" stroke-dasharray="${c * 0.3} ${c}" transform="rotate(${turn} ${cx} ${cy})"/>`;
  }
  const count = s.spin === 'dash' ? 8 : 6;
  const lead = (frame / FRAMES) * count;
  let back = '';
  let front = '';
  for (let i = 0; i < count; i++) {
    const a = (i / count) * 2 * Math.PI - Math.PI / 2;
    const age = (((lead - i) % count) + count) % count / count;
    const op = (1 - age * 0.8).toFixed(2);
    const x = cx + Math.cos(a) * r;
    const y = cy + Math.sin(a) * r;
    if (s.spin === 'dash') {
      const seg = `M${(cx + Math.cos(a) * r * 0.5).toFixed(2)} ${(cy + Math.sin(a) * r * 0.5).toFixed(2)}L${x.toFixed(2)} ${y.toFixed(2)}`;
      back += `<path d="${seg}" stroke="${s.edge}" stroke-width="4.4" stroke-linecap="round"/>`;
      front += `<path d="${seg}" stroke="${s.body}" stroke-opacity="${op}" stroke-width="2" stroke-linecap="round"/>`;
    } else {
      const q = r * (0.36 - age * 0.12);
      back += `<circle cx="${x.toFixed(2)}" cy="${y.toFixed(2)}" r="${(q + 1.3).toFixed(2)}" fill="${s.edge}"/>`;
      front += `<circle cx="${x.toFixed(2)}" cy="${y.toFixed(2)}" r="${q.toFixed(2)}" fill="${s.body}"/>`;
    }
  }
  return back + front;
}

const OPEN_ARROW = '<path d="M6 5L11 21M6 5L22 10M6 5L20 19"/>';

function vectorGlyph(s: Style & { arrow: keyof typeof ARROWS | 'open' }, state: CursorState, frame: number): Glyph {
  const arrow = () => (s.arrow === 'open' ? line(s, OPEN_ARROW) : solid(s, `<path d="${ARROWS[s.arrow][0]}"/>`));
  const tip: Point = s.arrow === 'open' ? [6, 5] : [ARROWS[s.arrow][1], ARROWS[s.arrow][2]];
  if (s.arrow === 'open') {
    if (state === 'pointer') return [line(s, '<g transform="translate(5 5)"><path d="M6 5L10 17M6 5L18 9M6 5L17 16"/></g><path d="M11 5V3M5 10H3M6.6 5.6L5.2 4.2"/>'), 11, 10];
    if (state === 'grab') return [line(s, '<circle cx="16" cy="16" r="9" stroke-dasharray="8.1 6"/><path d="M16 16h.01"/>'), 16, 16];
    if (state === 'grabbing') return [line(s, '<circle cx="16" cy="16" r="5.4"/><path d="M16 16h.01"/>'), 16, 16];
  }
  if (LINE[state]) {
    const extra = state === 'crosshair' ? '<path d="M16 16h.01"/>' : '';
    return [line(s, `<path d="${LINE[state]}"/>${extra}`), 16, 16];
  }
  switch (state) {
    case 'pointer': return [solid(s, HAND_POINT.parts, HAND_POINT.lines), 12, 3];
    case 'grab': return [solid(s, HAND_OPEN.parts, HAND_OPEN.lines), 16, 16];
    case 'grabbing': return [solid(s, HAND_FIST.parts, HAND_FIST.lines), 16, 16];
    case 'wait': return [spinner(s, 16, 16, 9, frame), 16, 16];
    case 'progress': return [`<g transform="translate(${tip[0] * 0.2} ${tip[1] * 0.2}) scale(.8)">${arrow()}</g>` + spinner({ ...s, lw: 1.8, ew: Math.min(s.ew, 1.2) }, 24, 23.5, 5, frame), tip[0], tip[1]];
    case 'not-allowed': return [line({ ...s, edge: PAPER, ew: 1.5 }, '<circle cx="16" cy="16" r="9"/><path d="M9.7 9.7L22.3 22.3"/>', STOP), 16, 16];
    case 'help': return [`<g transform="translate(${tip[0] * 0.2} ${tip[1] * 0.2}) scale(.8)">${arrow()}</g>` + line({ ...s, lw: 2.2 }, '<path d="M21.5 15.6C21.5 13.6 23 12.6 24.7 12.6C26.4 12.6 27.8 13.7 27.8 15.4C27.8 17.8 24.7 17.8 24.7 20.4M24.7 24.6h.01"/>'), tip[0], tip[1]];
    case 'zoom-in':
    case 'zoom-out': return [line(s, `<circle cx="14" cy="14" r="8"/><path d="M20 20L26.5 26.5M10.6 14H17.4${state === 'zoom-in' ? 'M14 10.6V17.4' : ''}"/>`), 14, 14];
    default: return [arrow(), tip[0], tip[1]];
  }
}

/* Pixel set: body pixels only on a 16 x 16 grid; the edge is computed around them. */
const PX: Partial<Record<CursorState, string[]>> = {
  default: ['', '.o', '.oo', '.ooo', '.oooo', '.ooooo', '.oooooo', '.ooooooo', '.oooo', '.oo.oo', '.o..oo', '.....oo', '.....oo'],
  pointer: ['', '....oo', '....oo', '....oo', '....oo.oo', '....oo.oo.oo', '....oo.oo.oo', '.oo.oooooooooo', '.oooooooooooo', '..oooooooooo', '...ooooooooo', '....oooooooo', '.....oooooo', '.....oooooo'],
  grab: ['', '......oo.oo', '...oo.oo.oo', '...oo.oo.oo.oo', '...oo.oo.oo.oo', '...oo.oo.oo.oo', '...ooooooooooo', 'oo.ooooooooooo', '.ooooooooooooo', '..oooooooooooo', '...oooooooooo', '....ooooooooo', '.....ooooooo', '.....ooooooo'],
  grabbing: ['', '', '', '', '', '...oo.oo.oo.o', '...oo.oo.oo.oo', '...ooooooooooo', '..oooooooooooo', '..oooooooooooo', '...ooooooooooo', '....ooooooooo', '.....ooooooo', '.....ooooooo'],
  text: ['', '.....oo.oo', '.......o', '.......o', '.......o', '.......o', '.......o', '.......o', '.......o', '.......o', '.......o', '.......o', '.......o', '.....oo.oo'],
};
type Ink = 'body' | 'dim' | 'stop';
const pixelKey = (x: number, y: number) => `${x},${y}`;

function pixelBody(state: CursorState, frame: number): [Map<string, Ink>, Point] {
  const on = new Map<string, Ink>();
  const set = (x: number, y: number, ink: Ink = 'body') => on.set(pixelKey(x, y), ink);
  const map = (rows: string[] = [], dx = 0, dy = 0) =>
    rows.forEach((row, y) => [...row].forEach((c, x) => c === 'o' && set(x + dx, y + dy)));
  /** Square points around a center. Three of them are strong: they move with the frame. */
  const ring = (center: number, points: Point[]) =>
    points.forEach(([x, y], i) => {
      const n = points.length;
      const age = (((Math.floor((frame * n) / FRAMES) - i) % n) + n) % n;
      for (let a = 0; a < 2; a++) for (let b = 0; b < 2; b++) set(center + x + a, center + y + b, age < 3 ? 'body' : 'dim');
    });
  const each = (from: number, to: number, center: number, draw: (x: number, y: number, distance: number) => void) => {
    for (let x = from; x < to; x++) for (let y = from; y < to; y++) draw(x, y, Math.hypot(x - center, y - center));
  };
  const horizontal = () => {
    for (let x = 2; x < 14; x++) set(x, 7);
    for (const [x, y] of [[3, 6], [3, 8], [4, 5], [4, 9], [12, 6], [12, 8], [11, 5], [11, 9]]) set(x, y);
  };
  const vertical = () => {
    for (let y = 2; y < 14; y++) set(7, y);
    for (const [x, y] of [[6, 3], [8, 3], [5, 4], [9, 4], [6, 12], [8, 12], [5, 11], [9, 11]]) set(x, y);
  };
  const diagonal = (f: (k: number) => number) => {
    for (let k = 3; k < 13; k++) set(f(k), k);
    for (let k = 0; k < 5; k++) {
      set(f(3), 3 + k);
      set(f(3 + k), 3);
      set(f(12), 12 - k);
      set(f(12 - k), 12);
    }
  };

  switch (state) {
    case 'wait':
      ring(7, [[0, -5], [4, -4], [5, 0], [4, 4], [0, 5], [-4, 4], [-5, 0], [-4, -4]]);
      return [on, [8, 8]];
    case 'progress':
      map(PX.default);
      ring(11, [[0, -2], [2, 0], [0, 2], [-2, 0]]);
      return [on, [1, 1]];
    case 'help':
      map(PX.default);
      map(['.oo', 'o..o', '...o', '..o', '', '..o'], 10, 1);
      return [on, [1, 1]];
    case 'not-allowed':
      each(1, 15, 7.5, (x, y, d) => {
        if ((d > 4.6 && d < 6.7) || (d <= 4.6 && Math.abs(x - y) < 1)) set(x, y, 'stop');
      });
      return [on, [8, 8]];
    case 'zoom-in':
    case 'zoom-out':
      each(1, 12, 6, (x, y, d) => {
        if (d > 3.9 && d < 5.2) set(x, y);
      });
      for (const k of [10, 11, 12, 13]) {
        set(k, k);
        set(k + 1, k);
      }
      for (const k of [5, 6, 7]) {
        set(k, 6);
        if (state === 'zoom-in') set(6, k);
      }
      return [on, [6, 6]];
    case 'crosshair':
      for (const k of [2, 3, 4, 5, 10, 11, 12, 13]) {
        set(k, 7);
        set(7, k);
      }
      return [on, [7, 7]];
    case 'ew-resize':
      horizontal();
      break;
    case 'ns-resize':
      vertical();
      break;
    case 'move':
      horizontal();
      vertical();
      break;
    case 'nwse-resize':
      diagonal((k) => k);
      break;
    case 'nesw-resize':
      diagonal((k) => 15 - k);
      break;
    default:
      map(PX[state]);
      if (state === 'default') return [on, [1, 1]];
      if (state === 'pointer') return [on, [4, 1]];
      if (state === 'text') return [on, [7, 7]];
  }
  return [on, [8, 8]];
}

function pixelGlyph(s: Style, state: CursorState, frame: number): Glyph {
  const [on, hot] = pixelBody(state, frame);
  const edge = new Set<string>();
  for (const key of on.keys()) {
    const [x, y] = key.split(',').map(Number);
    for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) if (!on.has(pixelKey(x + a, y + b))) edge.add(pixelKey(x + a, y + b));
  }
  const box = (key: string) => {
    const [x, y] = key.split(',').map(Number);
    return `M${x * 2} ${y * 2}h2v2h-2z`;
  };
  const pick = (ink: Ink) => [...on].filter(([, value]) => value === ink).map(([key]) => box(key)).join('');
  const edgeColor = state === 'not-allowed' ? PAPER : s.edge;
  return [
    `<g shape-rendering="crispEdges"><path fill="${edgeColor}" d="${[...edge].map(box).join('')}"/><path fill="${s.body}" d="${pick('body')}"/>` +
      `<path fill="#8492a6" d="${pick('dim')}"/><path fill="${STOP}" d="${pick('stop')}"/></g>`,
    hot[0] * 2,
    hot[1] * 2,
  ];
}

export interface DrawOptions {
  /** Color of the palette, #rrggbb. */
  accent: string;
  px?: number;
  /** Step of the turn of `wait` and `progress`. */
  frame?: number;
}

/** The drawing as an image address and its hot spot. */
export function drawCursor(set: Exclude<CursorSet, 'original'>, state: CursorState, { accent, px = 32, frame = 0 }: DrawOptions) {
  const base = SETS[set];
  const s: Style = { ...base, body: base.body === 'accent' ? accent : base.body };
  const { arrow } = s;
  const [inner, x, y] = arrow === 'pixel' ? pixelGlyph(s, state, frame) : vectorGlyph({ ...s, arrow }, state, frame);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${px}" height="${px}" viewBox="0 0 32 32">${inner}</svg>`;
  return { url: `data:image/svg+xml,${encodeURIComponent(svg)}`, x: Math.round((x * px) / 32), y: Math.round((y * px) / 32) };
}

/** Value of the CSS property. The native cursor of the same state is the reserve. */
export function cursorValue(set: Exclude<CursorSet, 'original'>, state: CursorState, options: DrawOptions): string {
  const { url, x, y } = drawCursor(set, state, options);
  return `url("${url}") ${x} ${y}, ${state}`;
}
