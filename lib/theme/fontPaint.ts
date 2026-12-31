/**
 * Puts the interface font and its weights on the page (browser side).
 *
 * `FontPaint` is everything the page needs to draw with a font. The last one is kept in
 * localStorage so ThemeInitScript can apply it BEFORE the first paint; the same script can also
 * receive it from the server. Files always come from SynerLink (`/api/ui-fonts`), never from
 * Google.
 */
import { applyFontToDocument, FONT_STORAGE_KEY, FONTS, isValidFontKey, resolveFontStack, SYSTEM_STACK } from './fonts';
import { levelsFor, nearestLevel, parseFontKey, scaleFor, weightsFromMask, type FontLevel } from './fontWeights';

export interface FontPaint {
  key: string;
  /** Google family; null for a built-in font with another weight. */
  family: string | null;
  generic: 'sans-serif' | 'serif' | 'monospace' | 'cursive';
  /** [file name in /api/ui-fonts/<family>/, font-weight descriptor] */
  faces: [file: string, weight: string][];
  /** body, small, strong, title. Null: the weights the application always had. */
  weights: [number, number, number, number] | null;
  /** False when the digits have different widths: amounts keep the original font. */
  equalDigits: boolean;
  /** size-adjust (%) of the font shown while the file arrives, so the text does not jump. */
  fallbackSize: number | null;
}

export interface FontDetails {
  paint: FontPaint;
  /** Levels this font offers. */
  levels: FontLevel[];
  /** Real weights of the font. */
  weights: number[];
  name: string;
  decorative: boolean;
}

export const FONT_PAINT_STORAGE_KEY = 'theme-font-paint';
/** Changes only if the stored files must be downloaded again (browsers keep them one year). */
export const FONT_FILES_VERSION = 1;
export const WEIGHT_VARIABLES = ['--fw-body', '--fw-small', '--fw-strong', '--fw-title'] as const;
/** Pages that follow the personal font. Public pages and the supplier portal do not. */
export const PERSONAL_FONT_PATHS = /^\/(home|dashboard|process|profile|a)(\/|$)/;
/** Same text in the list and in the file that Google cuts for it. */
export const FONT_SAMPLE_TEXT = 'Solicitud #1234, año ágil $ 1.250.000';

/** Weights of the self-hosted families (their files go from 400 to 700). */
const SELF_HOSTED_WEIGHTS = [400, 500, 600, 700];

export function fontFileUrl(family: string, file: string): string {
  return `/api/ui-fonts/${encodeURIComponent(family)}/${file}?v=${FONT_FILES_VERSION}`;
}

/** ThemeInitScript repeats these two texts; a test keeps both equal. */
export function faceCss(family: string, file: string, weight: string): string {
  return `@font-face{font-family:"${family}";src:url("${fontFileUrl(family, file)}") format("woff2");font-weight:${weight};font-display:swap}`;
}
export function paintStack(paint: FontPaint): string {
  return `"${paint.family}", "${paint.family} fallback", ${paint.generic === 'sans-serif' ? '' : `${paint.generic}, `}${SYSTEM_STACK}`;
}

/** Declares a font file once. Returns the new element, or null when it was already there. */
function mountFace(id: string, css: string): HTMLStyleElement | null {
  const declared = [...document.querySelectorAll('style[data-ui-font]')];
  if (declared.some((s) => s.getAttribute('data-ui-font') === id)) return null;
  const style = document.createElement('style');
  style.setAttribute('data-ui-font', id);
  style.textContent = css;
  document.head.append(style);
  return style;
}

function mountFaces(paint: FontPaint): HTMLStyleElement[] {
  const { family } = paint;
  if (!family) return [];
  return paint.faces.flatMap(([file, weight]) => mountFace(`${family}/${file}`, faceCss(family, file, weight)) ?? []);
}

/** Applies a font at once. The files must be declared, but they may still be on their way. */
export function applyFontPaint(paint: FontPaint): void {
  const root = document.documentElement;
  const parsed = parseFontKey(paint.key);
  applyFontToDocument(parsed?.family ? undefined : parsed?.base);
  if (paint.family) {
    mountFaces(paint);
    if (paint.fallbackSize) {
      mountFace(
        `${paint.family}/fallback`,
        `@font-face{font-family:"${paint.family} fallback";src:local("Arial");size-adjust:${paint.fallbackSize}%}`
      );
    }
    root.style.setProperty('--font-sans', paintStack(paint));
    root.setAttribute('data-font', 'google');
  }
  root.style.setProperty('--font-amount', paint.equalDigits ? '' : SYSTEM_STACK);
  WEIGHT_VARIABLES.forEach((name, i) => root.style.setProperty(name, paint.weights ? String(paint.weights[i]) : ''));
  if (paint.weights) root.setAttribute('data-fw', String(paint.weights[0]));
  else root.removeAttribute('data-fw');
}

/** The stored copy can be old or changed by hand. Same rules as ThemeInitScript. */
function hasPaintShape(value: unknown): value is FontPaint {
  if (typeof value !== 'object' || value === null) return false;
  const paint = value as FontPaint;
  const { weights, faces } = paint;
  const weightsAreRight =
    weights === null || (Array.isArray(weights) && weights.length === 4 && weights.every((w) => /^[3-9]00$/.test(String(w))));
  const facesAreRight =
    Array.isArray(faces) &&
    faces.every((f) => Array.isArray(f) && /^(variable|[3-9]00)$/.test(String(f[0])) && /^[3-9]00( [3-9]00)?$/.test(String(f[1])));
  return (
    weightsAreRight &&
    facesAreRight &&
    /^(sans-serif|serif|monospace|cursive)$/.test(String(paint.generic)) &&
    typeof paint.equalDigits === 'boolean' &&
    (paint.fallbackSize === null || typeof paint.fallbackSize === 'number') &&
    paint.family === (parseFontKey(paint.key)?.family ?? null) &&
    (paint.family === null || (faces.length > 0 && weights !== null))
  );
}

export function readStoredPaint(key: string): FontPaint | null {
  try {
    const paint = JSON.parse(localStorage.getItem(FONT_PAINT_STORAGE_KEY) ?? 'null') as unknown;
    return hasPaintShape(paint) && paint.key === key ? paint : null;
  } catch {
    return null;
  }
}

/** After a sign out nothing is stored until the next page load: a font still loading would write it again. */
let signedOut = false;

/** Keeps the choice for the next visit. */
export function storeFontKey(key: string): void {
  if (!signedOut) localStorage.setItem(FONT_STORAGE_KEY, key);
}

/** Keeps the font for the next first paint. */
export function storePaint(paint: FontPaint): void {
  if (signedOut) return;
  try {
    localStorage.setItem(FONT_PAINT_STORAGE_KEY, JSON.stringify(paint));
  } catch {
    // Storage full or blocked: the font is applied anyway, only later on the next visit.
  }
}

/** Sign out: the next person on this computer does not get the font of the previous one. */
export function clearStoredFont(): void {
  signedOut = true;
  try {
    localStorage.removeItem(FONT_STORAGE_KEY);
    localStorage.removeItem(FONT_PAINT_STORAGE_KEY);
  } catch {
    // Storage blocked: nothing was kept.
  }
}

/** Files the browser already keeps in its cache. */
const arrivedFiles = new Set<string>();

/** Downloads a font file. Rejects when it does not arrive. */
export async function fetchFontFile(family: string, file: string): Promise<ArrayBuffer> {
  const response = await fetch(fontFileUrl(family, file));
  if (!response.ok) throw new Error('font file not loaded');
  return response.arrayBuffer();
}

/** Runs `measure` with a hidden span. */
function withProbe<T>(style: string, measure: (span: HTMLSpanElement) => T): T {
  const span = document.createElement('span');
  span.style.cssText = `position:absolute;visibility:hidden;white-space:pre;${style}`;
  document.body.append(span);
  try {
    return measure(span);
  } finally {
    span.remove();
  }
}

function hasEqualDigits(family: string, weight: number): boolean {
  return withProbe(`font:${weight} 40px "${family}";font-variant-numeric:tabular-nums`, (span) => {
    const widths = [...'0123456789'].map((digit) => {
      span.textContent = digit.repeat(10);
      return span.getBoundingClientRect().width;
    });
    return Math.max(...widths) - Math.min(...widths) < 0.6;
  });
}

function measureFallbackSize(family: string, weight: number): number {
  const width = (font: string) =>
    withProbe(`font:${weight} 40px ${font}`, (span) => {
      span.textContent = `${FONT_SAMPLE_TEXT} autorización de compras`;
      return span.getBoundingClientRect().width;
    });
  return Math.min(160, Math.max(60, Math.round((width(`"${family}"`) / width('Arial')) * 1000) / 10));
}

const deviceWeights = new Map<string, number[]>();

/** Fonts of the device do not tell their weights: draw each one and keep those that look different. */
function weightsOfDeviceFont(stack: string): number[] {
  const known = deviceWeights.get(stack);
  if (known) return known;
  const canvas = document.createElement('canvas');
  canvas.width = 460;
  canvas.height = 60;
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (!context) return [400, 700];
  const draw = (weight: number) => {
    context.clearRect(0, 0, 460, 60);
    context.font = `${weight} 40px ${stack}`;
    context.fillText('Solicitud año 08', 4, 44);
    const { data } = context.getImageData(0, 0, 460, 60);
    let hash = 0;
    for (let i = 3; i < data.length; i += 4) hash = (hash * 31 + data[i]) | 0;
    return hash;
  };
  const picture = new Map([300, 400, 500, 600, 700, 800, 900].map((w) => [w, draw(w)]));
  const differs = (weight: number, ...others: number[]) => others.every((o) => picture.get(o) !== picture.get(weight));
  const weights = [400, 700];
  if (differs(300, 400)) weights.push(300);
  if (differs(500, 400, 700)) weights.push(500);
  if (differs(600, 400, 500, 700)) weights.push(600);
  if (differs(800, 700, 900)) weights.push(800);
  if (differs(900, 700)) weights.push(900);
  weights.sort((a, b) => a - b);
  deviceWeights.set(stack, weights);
  return weights;
}

function builtInDetails(key: string): FontDetails {
  const { base, level } = parseFontKey(key)!;
  const option = FONTS.find((f) => f.key === base)!;
  const weights = option.webFont ? SELF_HOSTED_WEIGHTS : weightsOfDeviceFont(resolveFontStack(base));
  const levels = levelsFor(weights);
  const body = nearestLevel(levels, level);
  const scale = scaleFor(weights, body);
  return {
    levels,
    weights,
    name: option.label,
    decorative: false,
    paint: {
      key,
      family: null,
      generic: 'sans-serif',
      faces: [],
      // Normal keeps exactly the weights the application always had.
      weights: body === 400 ? null : [scale.body, scale.small, scale.strong, scale.title],
      equalDigits: true,
      fallbackSize: null,
    },
  };
}

/**
 * Loads a font and measures it, without changing the page. Rejects when the files do not arrive:
 * the caller keeps the font it had.
 */
export async function prepareFont(key: string): Promise<FontDetails> {
  if (!isValidFontKey(key)) throw new Error('unknown font');
  if (!parseFontKey(key)?.family) return builtInDetails(key);
  const { findGoogleFont, googlePaint, isDecorative } = await import('./fontCatalog');
  const paint = googlePaint(key);
  const row = paint?.family ? findGoogleFont(paint.family) : undefined;
  if (!paint?.family || !paint.weights || !row) throw new Error('unknown font');
  const { family } = paint;
  // Ask for the files first: a browser that saw a declared font fail does not ask for it again on
  // the same page, so a retry would never work. The declaration then finds them in the cache.
  await Promise.all(
    paint.faces.map(async ([file]) => {
      const url = fontFileUrl(family, file);
      if (arrivedFiles.has(url)) return;
      await fetchFontFile(family, file);
      arrivedFiles.add(url);
    })
  );
  const added = mountFaces(paint);
  try {
    const loaded = await Promise.all(
      [...new Set(paint.weights)].map((w) => document.fonts.load(`${w} 16px "${paint.family}"`, 'Añ1'))
    );
    if (loaded.some((faces) => faces.length === 0)) throw new Error('font file not loaded');
  } catch (error) {
    // The files arrived but are not usable: remove the declaration so a retry starts clean.
    for (const style of added) style.remove();
    throw error;
  }
  paint.equalDigits = hasEqualDigits(paint.family, paint.weights[0]);
  paint.fallbackSize = measureFallbackSize(paint.family, paint.weights[0]);
  const weights = weightsFromMask(row[3]);
  return { paint, weights, levels: levelsFor(weights), name: row[0], decorative: isDecorative(row) };
}

/**
 * Shows the font of the person. Returns a function that cancels a pending change.
 * `personal` is false in public pages: they keep the fonts they always had.
 */
export function showFont(key: string, personal: boolean): () => void {
  const parsed = parseFontKey(key);
  const plainPaint: FontPaint = {
    key: parsed && !parsed.family ? parsed.base : 'sistema',
    family: null,
    generic: 'sans-serif',
    faces: [],
    weights: null,
    equalDigits: true,
    fallbackSize: null,
  };
  if (!parsed || !personal || key === plainPaint.key) {
    applyFontPaint(plainPaint);
    return () => undefined;
  }
  const stored = readStoredPaint(key);
  if (stored) {
    applyFontPaint(stored);
    return () => undefined;
  }
  let active = true;
  prepareFont(key).then(
    ({ paint }) => {
      if (!active) return;
      storePaint(paint);
      applyFontPaint(paint);
    },
    () => {
      // Without the files the page keeps the font it has; the next visit tries again.
      if (active && !parsed.family) applyFontPaint(plainPaint);
    }
  );
  return () => {
    active = false;
  };
}
