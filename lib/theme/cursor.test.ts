import { describe, expect, it } from 'vitest';
import { BUSY_FRAMES, CURSOR_SETS, CURSOR_STATES, SHEET_TRIES, cursorCss, drawnValue, normalizeCursor, rewriteRules, sheetRewriter, type DrawnSet } from './cursor';
import { cursorValue, drawCursor } from './cursorArt';

const accent = '#1f3a8a';

/** A rule as the browser gives it. */
function rule(values: Record<string, string>, priority = '') {
  const style = {
    getPropertyValue: (name: string) => values[name] ?? '',
    getPropertyPriority: () => priority,
    setProperty: (name: string, value: string, level: string) => {
      values[name] = value + (level ? ` !${level}` : '');
    },
  };
  return { values, css: { style } as unknown as CSSRule };
}

describe('cursor of the person', () => {
  it('anything unknown is the cursor of the computer', () => {
    for (const bad of [undefined, null, 'ink', [], { set: 'other', size: 'toString' }]) {
      expect(normalizeCursor(bad)).toEqual({ set: 'original', size: 'normal' });
    }
    expect(normalizeCursor({ set: 'pixel', size: 'small' })).toEqual({ set: 'pixel', size: 'small' });
  });

  it('draws each state of each cursor, with the hot spot inside', () => {
    for (const set of CURSOR_SETS.filter((s): s is DrawnSet => s !== 'original')) {
      const seen = new Set<string>();
      for (const state of CURSOR_STATES) {
        for (const px of [26, 32, 48]) {
          const { url, x, y } = drawCursor(set, state, { accent, px });
          expect(url).toMatch(/^data:image\/svg\+xml,/);
          expect(decodeURIComponent(url)).not.toMatch(/undefined|NaN/);
          expect(Math.min(x, y)).toBeGreaterThanOrEqual(0);
          expect(Math.max(x, y)).toBeLessThan(px);
          // Firefox and Chrome show the native cursor for a larger image.
          expect(px).toBeLessThanOrEqual(128);
        }
        seen.add(drawCursor(set, state, { accent }).url);
      }
      expect(seen.size).toBe(CURSOR_STATES.length);
      const turn = Array.from({ length: BUSY_FRAMES }, (_, frame) => cursorValue(set, 'wait', { accent, frame }));
      expect(new Set(turn).size).toBeGreaterThanOrEqual(8);
    }
    expect(decodeURIComponent(drawCursor('accent', 'default', { accent: '#abcdef' }).url)).toContain('#abcdef');
  });

  it('only a known name uses a drawing, and the native cursor is the reserve', () => {
    expect(drawnValue('pointer')).toBe('var(--c-pointer, pointer)');
    expect(drawnValue(' col-resize')).toBe('var(--c-ew-resize, col-resize)');
    for (const other of ['', 'auto', 'inherit', 'copy', 'none', 'var(--c-pointer, pointer)', 'url(x), auto']) expect(drawnValue(other)).toBeNull();
  });

  it('rewrites rules inside media queries and keeps their weight', () => {
    const plain = rule({ cursor: 'pointer' });
    const strong = rule({ cursor: 'not-allowed' }, 'important');
    const label = rule({ '--label-cursor': 'pointer' });
    const none = rule({ color: 'red' });
    rewriteRules([plain.css, { cssRules: [strong.css, label.css, none.css] } as unknown as CSSRule]);
    expect(plain.values).toEqual({ cursor: 'var(--c-pointer, pointer)' });
    expect(strong.values.cursor).toBe('var(--c-not-allowed, not-allowed) !important');
    expect(label.values).toEqual({ '--label-cursor': 'var(--c-pointer, pointer)' });
    expect(none.values).toEqual({ color: 'red' });
  });

  it('tries again a sheet that is still loading, and gives up on one that never opens', () => {
    const late = rule({ cursor: 'pointer' });
    let reads = 0;
    const sheet = (opensAt: number) =>
      ({
        get cssRules() {
          reads += 1;
          if (reads < opensAt) throw new Error('SecurityError');
          return [late.css];
        },
      }) as unknown as CSSStyleSheet;
    const loading = [sheet(3)];
    const rewrite = sheetRewriter();
    for (let i = 0; i < 6; i += 1) rewrite(loading);
    expect(late.values.cursor).toBe('var(--c-pointer, pointer)');
    expect(reads).toBe(3);

    reads = 0;
    const foreign = [sheet(Infinity)];
    for (let i = 0; i < SHEET_TRIES * 2; i += 1) rewrite(foreign);
    expect(reads).toBe(SHEET_TRIES);
  });

  it('gives every state its variable, only for a mouse', () => {
    const css = cursorCss((state) => `url("x") 1 1, ${state}`);
    for (const state of CURSOR_STATES) expect(css).toContain(`--c-${state}:url("x") 1 1, ${state}`);
    // The arrow of `auto` keeps its name: that is how the page knows where to look for text.
    expect(css).toContain('--c-auto:url("x") 1 1, auto}');
    expect(css.indexOf('@media (pointer:fine)')).toBeLessThan(css.indexOf('--c-default:'));
    // «grab» also matches «grabbing»: the longer name goes later and wins.
    expect(css.indexOf('cursor: grabbing"')).toBeGreaterThan(css.indexOf('cursor: grab"'));
  });
});
