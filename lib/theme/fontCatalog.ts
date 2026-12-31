import catalog from './googleFonts.json';
import { isValidFontKey } from './fonts';
import type { FontPaint } from './fontPaint';
import {
  levelsFor,
  nearestLevel,
  parseFontKey,
  scaleFor,
  weightsFromMask,
  type FontCategory,
  type FontRow,
} from './fontWeights';

/**
 * Google Fonts families a person can pick (allow list). The browser loads this module only when
 * it is needed: the profile panel, or a person whose font is one of these.
 */
export const GOOGLE_FONTS = catalog as unknown as FontRow[];

const BY_NAME = new Map(GOOGLE_FONTS.map((row) => [row[0], row]));

export const CATEGORY_LABELS: Record<FontCategory, string> = {
  s: 'Sin serifa',
  r: 'Con serifa',
  m: 'Monoespaciada',
  d: 'Para títulos',
  h: 'Manuscrita',
};

const GENERIC: Record<FontCategory, FontPaint['generic']> = {
  s: 'sans-serif',
  r: 'serif',
  m: 'monospace',
  d: 'sans-serif',
  h: 'cursive',
};

export function findGoogleFont(family: string): FontRow | undefined {
  return BY_NAME.get(family);
}

export function isDecorative(row: FontRow): boolean {
  return row[1] === 'd' || row[1] === 'h';
}

/** Full check of a key: the shape, and the family must be in the list. The server uses this one. */
export function isAllowedFontKey(key: unknown): key is string {
  if (!isValidFontKey(key)) return false;
  const family = parseFontKey(key)?.family;
  return !family || BY_NAME.has(family);
}

/** What the page needs to paint with a Google family. Null when the family is not in the list. */
export function googlePaint(key: string): FontPaint | null {
  const parsed = parseFontKey(key);
  const row = parsed?.family ? BY_NAME.get(parsed.family) : undefined;
  if (!parsed || !row) return null;
  const weights = weightsFromMask(row[3]);
  const scale = scaleFor(weights, nearestLevel(levelsFor(weights), parsed.level), !row[2]);
  const used = [...new Set(Object.values(scale))].sort((a, b) => a - b);
  return {
    key,
    family: row[0],
    generic: GENERIC[row[1]],
    faces: row[2]
      ? [['variable', `${weights[0]} ${weights[weights.length - 1]}`]]
      : used.map((w) => [String(w), String(w)]),
    weights: [scale.body, scale.small, scale.strong, scale.title],
    equalDigits: true,
    fallbackSize: null,
  };
}

const plain = (text: string) => text.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();

/**
 * Search by name. With no text, decorative families stay behind their own filter: they are
 * tiring as the font of a whole application.
 */
export function searchGoogleFonts(text: string, category: FontCategory | 'all'): FontRow[] {
  const query = plain(text);
  const found = GOOGLE_FONTS.filter(
    (row) =>
      (category === 'all' ? query !== '' || !isDecorative(row) : row[1] === category) &&
      (query === '' || plain(row[0]).includes(query))
  );
  if (!query) return found;
  const starts = (row: FontRow) => Number(plain(row[0]).startsWith(query));
  return found.sort((a, b) => starts(b) - starts(a));
}
