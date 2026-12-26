import type { MantineColorsTuple } from '@mantine/core';
import { hexToHsl, hslToHex, mixHex, normalizeHex } from './colorMath';
import { contrastRatio } from './contrast';
import type { PaletteMode, PaletteVars } from './palettes';
import { instanceBrand } from '../brand/config';

/*
 * Two-tone palettes keep their ORIGINAL color math (2026-12-07). The free color theme moved to
 * exact colors (customPalette.ts); sharing that code changed every duo palette's tones (dark
 * background turned wine-colored, buttons darker). These are the pre-change formulas, verbatim.
 */

/** Adjusts the tone until the accent reaches AA contrast (>= 4.5:1) against the background. */
function duoTuneAccent(hex: string, bg: string, mode: PaletteMode): string {
  const hsl = hexToHsl(hex);
  const h = hsl[0];
  let s = hsl[1];
  let l = hsl[2];
  s = Math.max(38, Math.min(82, s));
  if (mode === 'light') {
    l = Math.min(l, 42);
    while (contrastRatio(hslToHex(h, s, l), bg) < 4.5 && l > 10) l -= 2;
  } else {
    l = Math.max(l, 58);
    while (contrastRatio(hslToHex(h, s, l), bg) < 4.5 && l < 90) l += 2;
  }
  return hslToHex(h, s, l);
}

/** Dark mode: navy page with a subtle tint of the accent + AA accent. */
function duoDarkAppearance(hex: string): PaletteVars {
  const color = normalizeHex(hex) ?? '#2563eb';
  const bg = mixHex('#151c2e', color, 0.16);
  const accent = duoTuneAccent(color, bg, 'dark');
  return {
    bg,
    surface: mixHex('#1f2840', color, 0.18),
    surfaceRaised: mixHex('#283352', color, 0.2),
    header: mixHex('#121824', color, 0.14),
    accent,
    accentHover: mixHex(accent, '#ffffff', 0.14),
  };
}

/** Mantine `custom` scale of a two-tone palette (fixed lightness steps, default primary shade). */
export function duoMantineTuple(hex: string): MantineColorsTuple {
  const color = normalizeHex(hex) ?? '#2563eb';
  const [h, s] = hexToHsl(color);
  const lights = [96, 90, 80, 68, 56, 46, 38, 30, 22, 14];
  return lights.map((l) => hslToHex(h, Math.max(35, s), l)) as unknown as MantineColorsTuple;
}

/**
 * Combinaciones de dos tonos (como los temas de Chrome): un tono fuerte para botones y acentos,
 * y su pastel para el fondo de las páginas y las tarjetas, en lugar del blanco.
 *
 * Se eligen en el perfil junto a las paletas de un color y usan la misma lógica global
 * (variables --app-*, primaryColor de Mantine y el script del primer pintado). El acento se
 * ajusta solo hasta tener contraste AA contra su pastel (lib/theme/__tests__/paletteContrast).
 */

export type DuoPalette = {
  /** Clave estable guardada en el perfil (prefijo duo-). */
  key: string;
  label: string;
  /** Tono fuerte: botones, enlaces, acentos. */
  accent: string;
  /** Tono pastel: fondo de páginas (las tarjetas usan una versión aún más clara). */
  pastel: string;
};

/** The soft version of the standard palette: name and colors of the installation. The stored key never changes. */
function standardDuo(): DuoPalette {
  const brand = instanceBrand();
  if (!brand) return { key: 'duo-gss', label: 'GSS suave', accent: '#1f3a8a', pastel: '#e4eaf8' };
  return { key: 'duo-gss', label: `${brand.name} suave`, accent: brand.colors.primary, pastel: mixHex('#ffffff', brand.colors.primary, 0.12) };
}

export const DUO_PALETTES: DuoPalette[] = [
  standardDuo(),
  { key: 'duo-cielo', label: 'Cielo', accent: '#1d5fa8', pastel: '#e1eefa' },
  { key: 'duo-lavanda', label: 'Lavanda', accent: '#5b3fa8', pastel: '#ece6f8' },
  { key: 'duo-ciruela', label: 'Ciruela', accent: '#6b2a6e', pastel: '#f3e4f3' },
  { key: 'duo-rosa', label: 'Rosa', accent: '#a3245e', pastel: '#f9e4ee' },
  { key: 'duo-coral', label: 'Coral', accent: '#b3323f', pastel: '#fbe5e6' },
  { key: 'duo-durazno', label: 'Durazno', accent: '#a8481c', pastel: '#fbe9dd' },
  { key: 'duo-arena', label: 'Arena', accent: '#7a5a1e', pastel: '#f4ecdb' },
  { key: 'duo-oliva', label: 'Oliva', accent: '#5a6420', pastel: '#eef0dc' },
  { key: 'duo-salvia', label: 'Salvia', accent: '#2f6b4f', pastel: '#e3efe7' },
  { key: 'duo-turquesa', label: 'Turquesa', accent: '#0e6e72', pastel: '#dff2f1' },
  { key: 'duo-pizarra', label: 'Pizarra', accent: '#3b4a63', pastel: '#e6eaf1' },
];

export function findDuoPalette(key: unknown): DuoPalette | null {
  return typeof key === 'string' ? DUO_PALETTES.find((d) => d.key === key) ?? null : null;
}

/**
 * Claro: el pastel es el fondo y las tarjetas son un pastel más suave (nunca blanco puro), con
 * el acento oscurecido lo necesario para leerse. Oscuro: misma lógica que un color personalizado.
 */
export function appearanceFromDuo(duo: Pick<DuoPalette, 'accent' | 'pastel'>): {
  light: PaletteVars;
  dark: PaletteVars;
} {
  const bg = duo.pastel;
  const surface = mixHex('#ffffff', duo.pastel, 0.45);
  const raised = mixHex('#ffffff', duo.pastel, 0.3);
  const accent = duoTuneAccent(duo.accent, bg, 'light');
  return {
    light: {
      bg,
      surface,
      surfaceRaised: raised,
      header: surface,
      accent,
      accentHover: mixHex(accent, '#000000', 0.12),
    },
    dark: duoDarkAppearance(duo.accent),
  };
}
