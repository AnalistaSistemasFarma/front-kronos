/**
 * Weight rules of the interface font (2026-12-30).
 *
 * The person picks ONE level for the body text; the other three weights of the page follow from
 * it, so headings always stand out. Only weights the font really has are used: the browser never
 * fakes one.
 */

/** Row of googleFonts.json (see scripts/ui-fonts/build-catalog.mjs). */
export type FontRow = [family: string, category: FontCategory, variable: 0 | 1, weightMask: number];
export type FontCategory = 's' | 'r' | 'm' | 'd' | 'h';
export type FontLevel = 300 | 400 | 500 | 600;

export interface WeightScale {
  body: number;
  /** Small and secondary text: never thinner than normal. */
  small: number;
  /** Buttons, labels, table headings. */
  strong: number;
  title: number;
}

export const FONT_LEVELS: { value: FontLevel; label: string }[] = [
  { value: 300, label: 'Ligera' },
  { value: 400, label: 'Normal' },
  { value: 500, label: 'Media' },
  { value: 600, label: 'Seminegrita' },
];

const MASK_BITS: [weight: number, bit: number][] = [
  [300, 1],
  [500, 2],
  [600, 4],
  [800, 8],
  [900, 16],
];

/** Real weights of a family. 400 and 700 are always there. */
export function weightsFromMask(mask: number): number[] {
  return [400, 700, ...MASK_BITS.filter(([, bit]) => mask & bit).map(([w]) => w)].sort((a, b) => a - b);
}

/** A level needs its own weight and a bold at least 200 above it. */
export function levelsFor(weights: number[]): FontLevel[] {
  const max = Math.max(...weights);
  return FONT_LEVELS.map((l) => l.value).filter((w) => weights.includes(w) && max - w >= 200);
}

/** The level that will be used when the font does not offer the wanted one. */
export function nearestLevel(levels: FontLevel[], wanted: FontLevel): FontLevel {
  return levels.reduce<FontLevel>((best, l) => (Math.abs(l - wanted) < Math.abs(best - wanted) ? l : best), 400);
}

/**
 * The four weights of the page for a body level. Families with one file per weight share a single
 * bold (`oneBold`), so fewer files are downloaded.
 */
export function scaleFor(weights: number[], body: number, oneBold = false): WeightScale {
  const atLeast = (w: number) => weights.find((x) => x >= w) ?? weights[weights.length - 1];
  const title = atLeast(body + 300);
  return { body, small: Math.max(body, 400), strong: oneBold ? title : atLeast(body + 200), title };
}

export interface ParsedFontKey {
  /** Key without the level: a built-in key or `google:<Family>`. */
  base: string;
  /** Google family, or null for a built-in option. */
  family: string | null;
  level: FontLevel;
}

/** Also used, as text, by the script that runs before the first paint. */
export const FONT_KEY_PATTERN = /^(?:([a-z]+)|google:([A-Za-z0-9][A-Za-z0-9 ]{0,39}))(?:@([356]00))?$/;

/** Reads `sistema`, `sapsend@500`, `google:Montserrat@300`. Null when the text has another shape. */
export function parseFontKey(key: unknown): ParsedFontKey | null {
  const match = typeof key === 'string' ? FONT_KEY_PATTERN.exec(key) : null;
  if (!match) return null;
  const family = match[2] ?? null;
  return {
    base: family ? `google:${family}` : match[1],
    family,
    level: (match[3] ? Number(match[3]) : 400) as FontLevel,
  };
}

export function fontKeyOf(base: string, level: FontLevel): string {
  return level === 400 ? base : `${base}@${level}`;
}
