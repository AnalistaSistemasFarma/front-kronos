import type { MantineColorsTuple } from '@mantine/core';
import { contrastRatio } from './contrast';
import {
  appearanceFromColors,
  isCustomPaletteKey,
  mantineDarkScaleFromVars,
  parseCustomPalette,
  parseCustomPaletteHex,
} from './customPalette';
import { appearanceFromDuo, DUO_PALETTES, findDuoPalette } from './duoPalettes';
import { getAppTokens } from './tokens';
import { brandPaletteKey } from '../brand/colors';
import { brandName, instanceBrand } from '../brand/config';

/**
 * Catálogo de paletas de color seleccionables por el usuario.
 * Cada paleta mapea a un color base de Mantine (primaryColor) y expone un
 * swatch aproximado en hex para mostrarlo en la interfaz.
 */

export interface PaletteOption {
  /** Clave estable persistida en el perfil / localStorage */
  key: string;
  /** Nombre visible para el usuario */
  label: string;
  /** Color base de Mantine que se inyecta como primaryColor */
  primaryColor: string;
  /** Hex aproximado para pintar el swatch en la UI */
  swatch: string;
}

export const PALETTES: PaletteOption[] = [
  {
    key: 'gss',
    label: instanceBrand() ? brandName() : 'GSS Corporativo',
    primaryColor: 'blue',
    swatch: instanceBrand()?.colors.primary ?? '#1f3a8a',
  },
  { key: 'ocean', label: 'Océano', primaryColor: 'cyan', swatch: '#0891b2' },
  { key: 'sunset', label: 'Atardecer', primaryColor: 'orange', swatch: '#ea580c' },
  { key: 'forest', label: 'Bosque', primaryColor: 'green', swatch: '#16a34a' },
  { key: 'orchid', label: 'Orquídea', primaryColor: 'grape', swatch: '#9333ea' },
  { key: 'graphite', label: 'Grafito', primaryColor: 'gray', swatch: '#4b5563' },
  { key: 'cherry', label: 'Cereza', primaryColor: 'red', swatch: '#dc2626' },
  { key: 'mint', label: 'Menta', primaryColor: 'teal', swatch: '#0d9488' },
];

/** Paleta por defecto (corporativa GSS → azul) */
export const DEFAULT_PALETTE_KEY = 'gss';

/**
 * The standard palette is also the value stored for everyone who never chose one. With an
 * installation brand it takes the colors of that brand; the stored key stays the same.
 */
function effectiveKey(key: unknown): unknown {
  if (typeof key === 'string' && key !== DEFAULT_PALETTE_KEY && isValidPaletteKey(key)) return key;
  return brandPaletteKey() ?? key;
}

/** Clave de localStorage donde se persiste la paleta elegida */
export const PALETTE_STORAGE_KEY = 'theme-palette';

/** Paletas de un color + combinaciones de dos tonos (lib/theme/duoPalettes.ts). */
const PALETTE_KEYS = [...PALETTES.map((p) => p.key), ...DUO_PALETTES.map((d) => d.key)];

/** Set de claves válidas (para validar entradas del usuario/API) */
export const PALETTE_KEY_SET: ReadonlySet<string> = new Set(PALETTE_KEYS);

export function isValidPaletteKey(key: unknown): key is string {
  if (typeof key !== 'string') return false;
  if (PALETTE_KEY_SET.has(key)) return true;
  return isCustomPaletteKey(key);
}

/** Resuelve una clave de paleta a su color base de Mantine, con fallback al default */
export function resolvePrimaryColor(storedKey: unknown): string {
  const key = effectiveKey(storedKey);
  if (typeof key === 'string' && parseCustomPaletteHex(key)) return 'custom';
  if (findDuoPalette(key)) return 'custom';
  const found = PALETTES.find((p) => p.key === key);
  if (found) return found.primaryColor;
  const fallback = PALETTES.find((p) => p.key === DEFAULT_PALETTE_KEY);
  return fallback ? fallback.primaryColor : 'blue';
}

/**
 * Color con el que se genera la tupla `custom` de Mantine: el color personalizado o el tono
 * fuerte de una combinación de dos tonos. null para las paletas fijas (usan un color de Mantine).
 */
export function paletteCustomHex(storedKey: unknown): string | null {
  const key = effectiveKey(storedKey);
  if (typeof key !== 'string') return null;
  return parseCustomPaletteHex(key) ?? findDuoPalette(key)?.accent ?? null;
}

/** Lee la paleta guardada en localStorage (o null si no hay/ inválida) */
export function readStoredPalette(): string | null {
  if (typeof window === 'undefined') return null;
  try {
    const stored = localStorage.getItem(PALETTE_STORAGE_KEY);
    return isValidPaletteKey(stored) ? stored : null;
  } catch {
    return null;
  }
}

/** Refleja la paleta activa como atributo data-palette en :root */
export function applyPaletteToDocument(key: string) {
  if (typeof document === 'undefined') return;
  const resolved = isValidPaletteKey(key) ? key : DEFAULT_PALETTE_KEY;
  document.documentElement.setAttribute('data-palette', resolved);
}

export type PaletteMode = 'light' | 'dark';

/** Variables de superficie/acento derivadas de la paleta para un modo dado */
export interface PaletteVars {
  /** Fondo de la app (near-white/near-black con un lavado MUY sutil del hue) */
  bg: string;
  /** Superficie de tarjetas */
  surface: string;
  /** Superficie elevada */
  surfaceRaised: string;
  /** Fondo del header */
  header: string;
  /** Acento accesible (WCAG AA >= 4.5:1 contra bg de este modo) */
  accent: string;
  /** Acento en hover */
  accentHover: string;
  /** Free color theme only: readable secondary accent (light/outline/subtle buttons, badges). */
  accentSecondary?: string;
  /** Free color theme only: text, secondary text and borders tuned to its own background. */
  text?: string;
  textMuted?: string;
  border?: string;
  borderSubtle?: string;
}

/**
 * Apariencia por paleta y por modo. Generado con mezcla lineal del hue de la
 * paleta sobre bases neutras (light: near-white; dark: navy near-black) para
 * un tinte apenas perceptible, y acentos calibrados a WCAG AA (>= 4.5:1)
 * contra el fondo de cada modo. El acento claro sale del tono ~6-9 de la tupla
 * Mantine (oscurecido a mano cuando la tupla no alcanzaba AA: sunset/forest/
 * cherry/mint); el oscuro sale del tono ~3-4. Verificado en
 * lib/theme/__tests__/paletteContrast.test.ts.
 */
export const PALETTE_APPEARANCE: Record<string, { light: PaletteVars; dark: PaletteVars }> = {
  gss: {
    light: { bg: '#e7ebf1', surface: '#fbfbfd', surfaceRaised: '#fcfdfe', header: '#fbfbfd', accent: '#1864ab', accentHover: '#155693' },
    dark: { bg: '#161e33', surface: '#1f2944', surfaceRaised: '#283355', header: '#131a29', accent: '#4dabf7', accentHover: '#66b7f8' },
  },
  ocean: {
    light: { bg: '#e6eef3', surface: '#fafdfd', surfaceRaised: '#fcfefe', header: '#fafdfd', accent: '#0b7285', accentHover: '#096272' },
    dark: { bg: '#142235', surface: '#1e2d46', surfaceRaised: '#263857', header: '#121e2b', accent: '#3bc9db', accentHover: '#56d1e0' },
  },
  sunset: {
    light: { bg: '#eeeced', surface: '#fffcfa', surfaceRaised: '#fffdfc', header: '#fffcfa', accent: '#9a3412', accentHover: '#842d0f' },
    dark: { bg: '#201f2c', surface: '#292a3d', surfaceRaised: '#32354f', header: '#1d1b23', accent: '#ffa94d', accentHover: '#ffb566' },
  },
  forest: {
    light: { bg: '#e6eeef', surface: '#fafdfb', surfaceRaised: '#fcfefd', header: '#fafdfb', accent: '#166534', accentHover: '#13572d' },
    dark: { bg: '#15232f', surface: '#1f2e41', surfaceRaised: '#273952', header: '#121f26', accent: '#69db7c', accentHover: '#7ee08e' },
  },
  orchid: {
    light: { bg: '#ebeaf5', surface: '#fdfbff', surfaceRaised: '#fefdff', header: '#fdfbff', accent: '#9c36b5', accentHover: '#862e9c' },
    dark: { bg: '#1b1d37', surface: '#252949', surfaceRaised: '#2d335a', header: '#18192e', accent: '#da77f2', accentHover: '#df8af4' },
  },
  graphite: {
    light: { bg: '#e8ecf0', surface: '#fbfcfc', surfaceRaised: '#fdfdfd', header: '#fbfcfc', accent: '#495057', accentHover: '#3f454b' },
    dark: { bg: '#181f31', surface: '#212a42', surfaceRaised: '#2a3553', header: '#151b27', accent: '#ced4da', accentHover: '#d5dadf' },
  },
  cherry: {
    light: { bg: '#edeaee', surface: '#fefbfb', surfaceRaised: '#fffcfc', header: '#fefbfb', accent: '#c92a2a', accentHover: '#ad2424' },
    dark: { bg: '#1f1d2e', surface: '#28283f', surfaceRaised: '#313250', header: '#1c1924', accent: '#ff8787', accentHover: '#ff9898' },
  },
  mint: {
    light: { bg: '#e6eef1', surface: '#fafdfd', surfaceRaised: '#fcfefe', header: '#fafdfd', accent: '#0f766e', accentHover: '#0d655f' },
    dark: { bg: '#152233', surface: '#1e2d44', surfaceRaised: '#273855', header: '#121e29', accent: '#38d9a9', accentHover: '#54deb5' },
  },
  // Combinaciones de dos tonos: fondo y tarjetas en el pastel, acento en el tono fuerte.
  ...Object.fromEntries(DUO_PALETTES.map((d) => [d.key, appearanceFromDuo(d)])),
};

/** Devuelve las variables de apariencia de una paleta+modo, con fallback al default */
export function getPaletteAppearance(storedKey: unknown, mode: PaletteMode): PaletteVars {
  const key = effectiveKey(storedKey);
  const custom = parseCustomPalette(key);
  if (custom) {
    return appearanceFromColors(custom.primary, custom.secondary)[mode];
  }
  const entry =
    PALETTE_APPEARANCE[typeof key === 'string' && PALETTE_KEY_SET.has(key) ? key : DEFAULT_PALETTE_KEY];
  return entry[mode];
}

/**
 * Color of the buttons (index 6 of the Mantine `custom` scale) for a mode: the secondary color
 * when there is one (the main one paints the background), otherwise the main color. In dark
 * mode, if it would vanish on the dark page (< 3:1), the readable accent is used instead.
 */
export function paletteButtonHex(storedKey: unknown, mode: PaletteMode): string | null {
  const key = effectiveKey(storedKey);
  // Free color themes only: two-tone palettes keep their original scale (duoMantineTuple).
  const custom = parseCustomPalette(key);
  const hex = custom ? custom.secondary ?? custom.primary : null;
  if (!hex) return null;
  if (mode === 'light') return hex;
  const vars = getPaletteAppearance(key, 'dark');
  return contrastRatio(hex, vars.bg) >= 3 ? hex : vars.accent;
}

/**
 * Separate scale for the soft (light/outline/subtle) pieces. Always null since 2026-12-07: the
 * secondary color now drives EVERY button through the main Mantine scale (paletteButtonHex),
 * so there is no second button color. Kept so callers (useSoftAccentColor) fall back to their
 * original look.
 */
export function paletteSecondaryHex(_key: unknown, _mode: PaletteMode): string | null {
  return null;
}

/**
 * Free color theme, dark mode: readable text color of the soft (light/outline/subtle) variants
 * of the button scale (`custom`). Empty for any other palette.
 */
export function paletteSoftVariantText(storedKey: unknown): Partial<Record<'custom' | 'secondary', string>> {
  const key = effectiveKey(storedKey);
  if (!parseCustomPalette(key)) return {};
  return { custom: getPaletteAppearance(key, 'dark').accent };
}

/** Mantine `dark` scale for a free color theme in dark mode; null keeps the default navy one. */
export function paletteDarkScale(storedKey: unknown): MantineColorsTuple | null {
  const key = effectiveKey(storedKey);
  if (!isCustomPaletteKey(key)) return null;
  return mantineDarkScaleFromVars(getPaletteAppearance(key, 'dark'));
}

/**
 * CSS variable name -> value map for a given appearance. Text and borders fall back to
 * the mode tokens, so leaving a free color theme also restores them.
 */
export function paletteVarsToCss(v: PaletteVars, mode: PaletteMode = 'light'): Record<string, string> {
  const tokens = getAppTokens(mode);
  const text = v.text ?? tokens.text;
  const muted = v.textMuted ?? tokens.textMuted;
  const border = v.border ?? tokens.border;
  return {
    '--app-text': text,
    '--foreground': text,
    '--app-text-muted': muted,
    '--app-accent-secondary': v.accentSecondary ?? v.accent,
    // Glow of new chat replies: only with a chosen secondary color. Empty removes it
    // (setProperty with '') so the CSS fallback color applies.
    '--app-reply-glow': v.accentSecondary ?? '',
    '--app-border': border,
    '--app-border-subtle': v.borderSubtle ?? tokens.borderSubtle,
    // Keep Mantine text/borders in sync with the free theme (inputs, menus, dimmed labels).
    '--mantine-color-text': text,
    '--mantine-color-bright': text,
    '--mantine-color-default-color': text,
    '--mantine-color-dimmed': muted,
    '--mantine-color-default-border': border,
    '--app-bg': v.bg,
    '--background': v.bg,
    '--mantine-color-body': v.bg,
    '--app-surface': v.surface,
    '--surface': v.surface,
    '--app-surface-raised': v.surfaceRaised,
    '--surface-muted': v.surfaceRaised,
    '--app-header': v.header,
    '--app-accent': v.accent,
    '--app-accent-hover': v.accentHover,
    '--mantine-color-anchor': v.accent,
  };
}

/** Applies the active palette tint + accent as inline styles on :root */
export function applyPaletteAppearanceToDocument(key: string, mode: PaletteMode) {
  if (typeof document === 'undefined') return;
  const vars = paletteVarsToCss(getPaletteAppearance(key, mode), mode);
  const root = document.documentElement;
  for (const [k, val] of Object.entries(vars)) {
    root.style.setProperty(k, val);
  }
  // The first-paint script (ThemeInitScript) reuses these exact values on the next load, so a
  // free color theme does not flash the default colors before React starts.
  try {
    const other: PaletteMode = mode === 'dark' ? 'light' : 'dark';
    const cache = {
      key,
      [mode]: vars,
      [other]: paletteVarsToCss(getPaletteAppearance(key, other), other),
    };
    localStorage.setItem(PALETTE_CSS_CACHE_KEY, JSON.stringify(cache));
  } catch {
    // Storage blocked: the next load just paints the default colors for a moment.
  }
}

/** localStorage key with the CSS variables of the last applied palette + mode. */
export const PALETTE_CSS_CACHE_KEY = 'theme-palette-css';
