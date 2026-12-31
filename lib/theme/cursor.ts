/**
 * Cursor of the interface (2026-12-30): what a person chose in «Configuración → Cursor». Without a choice nothing here
 * runs and the page keeps the cursor of the computer. The drawings are in `cursorArt.ts`.
 *
 * The app says `cursor: pointer` in hundreds of places (its own CSS, Mantine and inline styles). With a drawing on,
 * each of those rules becomes `var(--c-pointer, pointer)` in the open page: it keeps its weight and its conditions,
 * and without the variable it is the native cursor again.
 */
export const CURSOR_SETS = ['original', 'ink', 'soft', 'accent', 'stroke', 'pixel', 'signal'] as const;
export type CursorSet = (typeof CURSOR_SETS)[number];
export type DrawnSet = Exclude<CursorSet, 'original'>;

/** Side of the drawing, in pixels. */
export const CURSOR_SIZES = { small: 26, normal: 32, large: 48 } as const;
export type CursorSize = keyof typeof CURSOR_SIZES;

export interface CursorPrefs {
  set: CursorSet;
  size: CursorSize;
}

export const CURSOR_STATES = [
  'default',
  'pointer',
  'text',
  'wait',
  'progress',
  'grab',
  'grabbing',
  'move',
  'ew-resize',
  'ns-resize',
  'nwse-resize',
  'nesw-resize',
  'not-allowed',
  'help',
  'crosshair',
  'zoom-in',
  'zoom-out',
] as const;
export type CursorState = (typeof CURSOR_STATES)[number];

/** Native names that use the drawing of another state. Any other name (`copy`, `cell`…) stays native. */
const SAME_DRAWING: Record<string, CursorState> = {
  'col-resize': 'ew-resize',
  'e-resize': 'ew-resize',
  'w-resize': 'ew-resize',
  'row-resize': 'ns-resize',
  'n-resize': 'ns-resize',
  's-resize': 'ns-resize',
  'all-scroll': 'move',
};
const KEYWORDS = new Map<string, CursorState>([...CURSOR_STATES.map((s) => [s, s] as const), ...Object.entries(SAME_DRAWING)]);

/** Drawings of one turn of `wait` and `progress`. */
export const BUSY_FRAMES = 12;
const FRAME_MS = 80;
/** How often it looks for new style sheets and for something busy under the mouse. */
const LOOK_MS = 250;

/** Validated value; anything unknown is the cursor of the computer, in its normal size. */
export function normalizeCursor(value: unknown): CursorPrefs {
  const v = (value && typeof value === 'object' ? value : {}) as { set?: unknown; size?: unknown };
  return {
    set: CURSOR_SETS.find((s) => s === v.set) ?? 'original',
    size: typeof v.size === 'string' && Object.hasOwn(CURSOR_SIZES, v.size) ? (v.size as CursorSize) : 'normal',
  };
}

/** Main color of the active palette and mode. The drawings go inside an image address: only a plain color passes. */
export function currentAccent(): string {
  const color = getComputedStyle(document.documentElement).getPropertyValue('--mantine-primary-color-filled').trim();
  return /^#[0-9a-f]{6}$/i.test(color) ? color : '#1f3a8a';
}

/** `pointer` → `var(--c-pointer, pointer)`. Null for a value without a drawing. */
export function drawnValue(value: string): string | null {
  const keyword = value.trim();
  const state = KEYWORDS.get(keyword);
  return state ? `var(--c-${state}, ${keyword})` : null;
}

/** Variables of Mantine that end in a `cursor` property. */
const CURSOR_VARIABLES = ['--label-cursor', '--input-cursor', '--switch-cursor', '--mantine-cursor-type'];

/** Changes the cursor rules of a sheet, also inside media queries and layers. */
export function rewriteRules(rules: Iterable<CSSRule>): void {
  for (const rule of rules) {
    const { style, cssRules, styleSheet } = rule as CSSStyleRule & CSSImportRule;
    if (style) {
      for (const property of ['cursor', ...CURSOR_VARIABLES]) {
        const value = drawnValue(style.getPropertyValue(property));
        if (!value) continue;
        const priority = style.getPropertyPriority(property);
        style.setProperty(property, value, priority);
        // Paragraphs inside a clickable card show its cursor, as they do without a drawing.
        if (property === 'cursor') style.setProperty('--c-plain', value, priority);
      }
    }
    if (styleSheet) rewriteRules(styleSheet.cssRules);
    if (cssRules?.length) rewriteRules(cssRules);
  }
}

const inlineSelector = (keyword: string) =>
  // As React writes it on the server and as the browser writes it later. The start keeps out names such as `--label-cursor`.
  [`^="cursor: ${keyword}"`, `*=" cursor: ${keyword}"`, `^="cursor:${keyword}"`, `*=";cursor:${keyword}"`].map((s) => `[style${s}]`).join(',');

/** Styles of a cursor. `value` gives the image of each state. */
export function cursorCss(value: (state: CursorState) => string): string {
  const drawn = (selector: string, state: CursorState) => `${selector}{cursor:var(--c-${state});--c-plain:var(--c-${state})}`;
  return `@layer cursor-base{
html{cursor:var(--c-default)}
${drawn('a[href]', 'pointer')}
${drawn('button,select,label,input', 'default')}
${drawn('input:not([type=checkbox],[type=radio],[type=button],[type=submit],[type=reset],[type=range],[type=color],[type=file]),textarea,[contenteditable=true]', 'text')}
p,h1,h2,h3,h4,h5,h6,td,dd,blockquote,pre{cursor:var(--c-plain)}
}
@media (pointer:fine){
html[data-cursor]{${CURSOR_STATES.map((s) => `--c-${s}:${value(s)}`).join(';')};--c-plain:var(--c-text)}
${[...KEYWORDS].map(([keyword, state]) => `${inlineSelector(keyword)}{cursor:var(--c-${state})!important;--c-plain:var(--c-${state})!important}`).join('\n')}
}`;
}

const done = new WeakSet<CSSStyleSheet>();

function rewriteNewSheets(): void {
  for (const sheet of document.styleSheets) {
    if (done.has(sheet)) continue;
    done.add(sheet);
    try {
      rewriteRules(sheet.cssRules);
    } catch {
      // A sheet of another site cannot be read: its rules keep the native cursor.
    }
  }
}

/** A CSS cursor image is always still: while the thing under the mouse is busy, each drawing replaces the last one. */
function busyCursor(value: (state: 'wait' | 'progress', frame: number) => string) {
  let element: HTMLElement | null = null;
  let before = '';
  let written = '';
  let state: 'wait' | 'progress' = 'wait';
  let frame = 0;
  let timer: ReturnType<typeof setInterval> | undefined;

  const restore = () => {
    // Something else changed it meanwhile: that one stays.
    if (element && element.style.cursor === written) {
      if (before) element.style.cursor = before;
      else element.style.removeProperty('cursor');
    }
    element = null;
  };
  const paint = () => {
    if (!element) return;
    if (element.style.cursor !== written) {
      element = null;
      return;
    }
    frame = (frame + 1) % BUSY_FRAMES;
    element.style.setProperty('cursor', value(state, frame), 'important');
    written = element.style.cursor;
  };
  const stop = () => {
    clearInterval(timer);
    timer = undefined;
    restore();
  };

  return {
    stop,
    look() {
      restore();
      const under = [...document.querySelectorAll<HTMLElement>(':hover')].at(-1);
      const found = under?.style && /(wait|progress)$/.exec(getComputedStyle(under).cursor)?.[1];
      if (!under || !found) return stop();
      element = under;
      before = under.style.cursor;
      written = before;
      state = found as typeof state;
      paint();
      timer ??= setInterval(paint, FRAME_MS);
    },
  };
}

/** Puts a drawing on the page. The answer takes everything away and the native cursor returns. */
export async function applyCursor({ set, size }: { set: DrawnSet; size: CursorSize }, still: boolean, signal: AbortSignal): Promise<void> {
  const { cursorValue } = await import('./cursorArt');
  if (signal.aborted) return;
  const accent = currentAccent();
  const px = CURSOR_SIZES[size];
  const root = document.documentElement;
  const style = document.createElement('style');
  style.dataset.cursorStyle = '';
  style.textContent = cursorCss((state) => cursorValue(set, state, { accent, px }));
  // First in the page: its layer is the weakest one, below any rule of the app.
  document.head.prepend(style);
  if (style.sheet) done.add(style.sheet);
  root.dataset.cursor = set;
  rewriteNewSheets();

  const frames = new Map<string, string>();
  const busy = busyCursor((state, frame) => {
    const key = state + frame;
    if (!frames.has(key)) frames.set(key, cursorValue(set, state, { accent, px, frame }));
    return frames.get(key)!;
  });
  const timer = setInterval(() => {
    if (document.hidden) return;
    rewriteNewSheets();
    if (!still) busy.look();
  }, LOOK_MS);

  signal.addEventListener('abort', () => {
    clearInterval(timer);
    busy.stop();
    style.remove();
    // The next cursor may be on the page already.
    if (!document.querySelector('style[data-cursor-style]')) delete root.dataset.cursor;
  });
}
