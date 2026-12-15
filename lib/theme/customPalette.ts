import type { MantineColorsTuple } from '@mantine/core';
import { contrastRatio } from './contrast';
import { hexToHsl, hslToHex, mixHex, normalizeHex } from './colorMath';
import type { PaletteMode, PaletteVars } from './palettes';

/**
 * Free color theme chosen in the profile.
 *
 * Keys: `custom:#rrggbb` (main color only) or `custom:#rrggbb:#rrggbb` (main + secondary).
 *   - Main color: the page background, cards and header are derived from it.
 *   - Secondary color (2026-12-07, Juan: "the main one for the background and the secondary
 *     for the buttons"): every button and interactive accent (filled/soft buttons, links,
 *     switches, active tabs). Without a secondary, the main color is used for those too.
 *   - `accentSecondary` is then the readable main color: the "other" color of the theme
 *     (e.g. the glow of chat replies).
 *
 * Fidelity first (2026-12-07, Juan: picking black turned it into a dark blue): the
 * backgrounds are built FROM the chosen hue and saturation, never by tinting the navy/blue
 * defaults, and a neutral color (black, gray, white) stays neutral. Colors are only moved in
 * LIGHTNESS, and only as much as needed to keep text and accents readable (WCAG AA 4.5:1).
 */

export const CUSTOM_PALETTE_PREFIX = 'custom:';

const ONE_COLOR_KEY_RE = /^custom:(#[0-9a-fA-F]{6})$/;
const TWO_COLOR_KEY_RE = /^custom:(#[0-9a-fA-F]{6}):(#[0-9a-fA-F]{6})$/;
const AA = 4.5;
/** Below this saturation a color is treated as neutral (black, grays, white). */
const NEUTRAL_SATURATION = 4;

export interface CustomPaletteColors {
  primary: string;
  secondary: string | null;
}

export function isCustomPaletteKey(key: unknown): key is string {
  return typeof key === 'string' && (ONE_COLOR_KEY_RE.test(key) || TWO_COLOR_KEY_RE.test(key));
}

export function parseCustomPalette(key: unknown): CustomPaletteColors | null {
  if (typeof key !== 'string') return null;
  const two = TWO_COLOR_KEY_RE.exec(key);
  if (two) return { primary: two[1].toLowerCase(), secondary: two[2].toLowerCase() };
  const one = ONE_COLOR_KEY_RE.exec(key);
  return one ? { primary: one[1].toLowerCase(), secondary: null } : null;
}

/** Main color of a custom key (kept for callers that only need one color). */
export function parseCustomPaletteHex(key: string): string | null {
  return parseCustomPalette(key)?.primary ?? null;
}

export function toCustomPaletteKey(primary: string, secondary?: string | null): string | null {
  const main = normalizeHex(primary);
  if (!main) return null;
  const second = secondary ? normalizeHex(secondary) : null;
  return second ? `${CUSTOM_PALETTE_PREFIX}${main}:${second}` : `${CUSTOM_PALETTE_PREFIX}${main}`;
}

const clamp = (n: number, min: number, max: number) => Math.max(min, Math.min(max, n));

/**
 * The chosen color as is when it already reads against `bg` (>= 4.5:1); otherwise only its
 * lightness moves (darker on light backgrounds, lighter on dark ones) until it does. Hue and
 * saturation are kept, so black stays black/gray and a brand color keeps its tone.
 */
export function tuneAccent(hex: string, bg: string, mode: PaletteMode): string {
  const color = normalizeHex(hex) ?? '#2563eb';
  if (contrastRatio(color, bg) >= AA) return color;
  const [h, s, l0] = hexToHsl(color);
  let l = l0;
  if (mode === 'light') {
    while (contrastRatio(hslToHex(h, s, l), bg) < AA && l > 0) l -= 1;
  } else {
    while (contrastRatio(hslToHex(h, s, l), bg) < AA && l < 100) l += 1;
  }
  return hslToHex(h, s, l);
}

/** Darkest/lightest text of the given hue that still reads on every background passed. */
function readableText(h: number, s: number, startL: number, mode: PaletteMode, backgrounds: string[]): string {
  let l = startL;
  const ok = () => backgrounds.every((bg) => contrastRatio(hslToHex(h, s, l), bg) >= AA);
  while (!ok() && (mode === 'light' ? l > 0 : l < 100)) l += mode === 'light' ? -1 : 1;
  return hslToHex(h, s, l);
}

/** `primary` builds the background; `button` is the color of buttons and accents. */
function lightAppearance(primary: string, button: string): PaletteVars {
  const [h, s0] = hexToHsl(primary);
  const neutral = s0 < NEUTRAL_SATURATION;
  // A calmer version of the main color, so the page does not shout.
  const s = neutral ? 0 : Math.min(s0 * 0.5, 40);
  const bg = hslToHex(h, s, 94);
  const surface = mixHex('#ffffff', bg, 0.45);
  const raised = mixHex('#ffffff', bg, 0.3);
  const textS = neutral ? 0 : Math.min(s, 14);
  const text = readableText(h, textS, 11, 'light', [bg, surface]);
  const textMuted = readableText(h, neutral ? 0 : Math.min(s, 18), 38, 'light', [bg, surface]);
  const accent = tuneAccent(button, bg, 'light');
  return {
    bg,
    surface,
    surfaceRaised: raised,
    header: surface,
    accent,
    accentHover: mixHex(accent, '#000000', 0.12),
    ...(button !== primary ? { accentSecondary: tuneAccent(primary, bg, 'light') } : {}),
    text,
    textMuted,
    border: mixHex(bg, text, 0.14),
    borderSubtle: mixHex(bg, text, 0.07),
  };
}

function darkAppearance(primary: string, button: string): PaletteVars {
  const [h, s0, l0] = hexToHsl(primary);
  const neutral = s0 < NEUTRAL_SATURATION;
  const s = neutral ? 0 : Math.min(s0, 55) * 0.8;
  // Black stays black: a near-black main color gives a near-black page, not navy.
  const l = clamp(l0 * 0.22, 5, 12);
  const bg = hslToHex(h, s, l);
  const surface = hslToHex(h, s, l + 5);
  const raised = hslToHex(h, s, l + 9);
  const header = hslToHex(h, s, Math.max(l - 2, 2));
  const text = readableText(h, neutral ? 0 : Math.min(s, 30), 96, 'dark', [bg, surface, raised]);
  const textMuted = readableText(h, neutral ? 0 : Math.min(s, 22), 70, 'dark', [bg, surface]);
  const accent = tuneAccent(button, bg, 'dark');
  return {
    bg,
    surface,
    surfaceRaised: raised,
    header,
    accent,
    accentHover: mixHex(accent, '#ffffff', 0.14),
    ...(button !== primary ? { accentSecondary: tuneAccent(primary, bg, 'dark') } : {}),
    text,
    textMuted,
    // Same idea as light: borders come from this theme, not from the navy tokens.
    border: mixHex(surface, text, 0.16),
    borderSubtle: mixHex(surface, text, 0.08),
  };
}

/** Light and dark appearance for a main (background) color and an optional secondary (buttons) color. */
export function appearanceFromColors(
  primary: string,
  secondary: string | null = null,
): { light: PaletteVars; dark: PaletteVars } {
  const main = normalizeHex(primary) ?? '#2563eb';
  const second = secondary ? normalizeHex(secondary) : null;
  return {
    light: lightAppearance(main, second ?? main),
    dark: darkAppearance(main, second ?? main),
  };
}

/** Main color only. */
export function appearanceFromHex(hex: string): { light: PaletteVars; dark: PaletteVars } {
  return appearanceFromColors(hex, null);
}

/**
 * Mantine scale anchored on the EXACT color at index 6 (the filled shade used by buttons):
 * lighter steps mix toward white and darker ones toward black, so hue and saturation are the
 * chosen ones (black gives a gray scale, not a tinted one).
 */
export function mantineTupleFromHex(hex: string): MantineColorsTuple {
  const color = normalizeHex(hex) ?? '#2563eb';
  const toWhite = [0.94, 0.86, 0.72, 0.54, 0.36, 0.18];
  const toBlack = [0.15, 0.3, 0.45];
  return [
    ...toWhite.map((t) => mixHex(color, '#ffffff', t)),
    color,
    ...toBlack.map((t) => mixHex(color, '#000000', t)),
  ] as unknown as MantineColorsTuple;
}

/**
 * Mantine `dark` scale (menus, inputs, papers in dark mode) built from a dark appearance, so a
 * custom dark theme has no navy pieces left. Same shape as the default `appDark`:
 * 0 = text … 7 = raised, 8 = surface, 9 = page background.
 */
export function mantineDarkScaleFromVars(v: PaletteVars): MantineColorsTuple {
  const text = v.text ?? '#f0f4ff';
  const muted = v.textMuted ?? '#9ca8c7';
  return [
    text,
    mixHex(text, muted, 0.35),
    mixHex(text, muted, 0.7),
    muted,
    mixHex(muted, v.surfaceRaised, 0.4),
    mixHex(muted, v.surfaceRaised, 0.65),
    mixHex(muted, v.surfaceRaised, 0.85),
    v.surfaceRaised,
    v.surface,
    v.bg,
  ] as unknown as MantineColorsTuple;
}
