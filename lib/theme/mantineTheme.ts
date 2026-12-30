import {
  alpha,
  createTheme,
  defaultCssVariablesResolver,
  defaultVariantColorsResolver,
  type CSSVariablesResolver,
  type VariantColorsResolver,
  type MantineColorsTuple,
} from '@mantine/core';
import { darkTokens, lightTokens } from './tokens';
import { COLOR_ESTADO } from './estados';
import { brandScale } from '../brand/colors';

/** Pieces with a fixed `blue` also take the installation brand. Empty without a brand. */
function brandColors(): { blue?: MantineColorsTuple } {
  const blue = brandScale();
  return blue ? { blue } : {};
}

/** Escala dark navy (alineada a --app-bg / --app-surface) */
const appDark: MantineColorsTuple = [
  '#f0f4ff',
  '#e2e8f8',
  '#c5d0e6',
  '#9ca8c7',
  '#6b7a9e',
  '#4a5672',
  '#354060',
  '#283352',
  '#1f2840',
  '#151c2e',
];

const makeShared = (primaryColor: string) => ({
  primaryColor,
  // Colores de estado (éxito/error/advertencia): fijos, no dependen de la paleta.
  other: { estados: COLOR_ESTADO },
  defaultRadius: 'md' as const,
  // Una sola fuente de verdad: `--font-sans` en app/globals.css. Así la
  // preferencia de tipografía por perfil solo tendrá que redefinir esa
  // variable, sin tocar el tema ni recompilar nada.
  fontFamily: 'var(--font-sans, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif)',
  headings: {
    fontFamily: 'var(--font-sans, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif)',
    fontWeight: 'var(--fw-title, 700)',
  },
  autoContrast: true,
  luminanceThreshold: 0.35,
});

/** Variants that count as "secondary" pieces: soft, outlined and text-like buttons/badges. */
const SECONDARY_VARIANTS = new Set(['light', 'outline', 'subtle']);

/**
 * Free color theme with a secondary color (2026-12-07): the secondary pieces that did not ask
 * for a specific color (light/outline/subtle Button, ActionIcon, Badge, ThemeIcon…) use the
 * `secondary` scale; filled ones and anything with an explicit color keep theirs.
 */
function secondaryOptions(primaryColor: string, secondaryColors?: MantineColorsTuple) {
  if (!secondaryColors) return { colors: {}, extra: {} };
  const variantColorResolver: VariantColorsResolver = (input) => {
    // Always resolve a concrete color: Mantine may call with `color` undefined (uses primary).
    const color = input.color ?? primaryColor;
    if (color === primaryColor && SECONDARY_VARIANTS.has(input.variant)) {
      return defaultVariantColorsResolver({ ...input, color: 'secondary' });
    }
    return defaultVariantColorsResolver({ ...input, color });
  };
  return { colors: { secondary: secondaryColors }, extra: { variantColorResolver } };
}

/** Construye el tema claro inyectando el color primario de la paleta activa */
export function buildLightTheme(
  primaryColor: string = 'blue',
  customColors?: MantineColorsTuple,
  secondaryColors?: MantineColorsTuple,
  /** false for two-tone palettes: their scale keeps Mantine's default primary shade. */
  exactShade: boolean = true,
) {
  const secondary = secondaryOptions(primaryColor, secondaryColors);
  return createTheme({
    ...makeShared(primaryColor),
    // A custom scale has the exact chosen color at index 6: use it for filled buttons.
    ...(customColors && exactShade ? { primaryShade: 6 as const } : {}),
    ...secondary.extra,
    white: '#ffffff',
    black: '#1a1d21',
    colors: {
      dark: appDark,
      ...brandColors(),
      ...(customColors ? { custom: customColors } : {}),
      ...secondary.colors,
    },
  });
}

/** Construye el tema oscuro inyectando el color primario de la paleta activa */
export function buildDarkTheme(
  primaryColor: string = 'blue',
  customColors?: MantineColorsTuple,
  /** Free color theme: its own dark scale instead of the navy one. */
  darkScale?: MantineColorsTuple,
  secondaryColors?: MantineColorsTuple,
  exactShade: boolean = true,
  /**
   * Free color theme: readable color (on the dark page) per scale name for the soft variants.
   * With the exact color at index 6, Mantine's dark formulas pick index 1 for light buttons:
   * almost white, so the color did not show. appCssVariablesResolver uses these instead.
   */
  softVariantText?: Partial<Record<'custom' | 'secondary', string>>,
) {
  const secondary = secondaryOptions(primaryColor, secondaryColors);
  const shared = makeShared(primaryColor);
  return createTheme({
    ...shared,
    ...(customColors && exactShade ? { primaryShade: 6 as const } : {}),
    ...secondary.extra,
    other: { ...shared.other, softVariantText: softVariantText ?? {} },
    white: darkScale ? darkScale[0] : '#f0f4ff',
    black: darkScale ? darkScale[9] : '#121824',
    colors: {
      dark: darkScale ?? appDark,
      ...brandColors(),
      ...(customColors ? { custom: customColors } : {}),
      ...secondary.colors,
    },
  });
}

/** Dark mode light/outline/subtle colors of the free theme scales (see buildDarkTheme). */
function softVariantVariables(map: unknown): Record<string, string> {
  if (!map || typeof map !== 'object') return {};
  const out: Record<string, string> = {};
  for (const [name, hex] of Object.entries(map as Record<string, string | undefined>)) {
    if (!hex) continue;
    out[`--mantine-color-${name}-text`] = hex;
    out[`--mantine-color-${name}-light-color`] = hex;
    out[`--mantine-color-${name}-outline`] = hex;
    out[`--mantine-color-${name}-light`] = alpha(hex, 0.16);
    out[`--mantine-color-${name}-light-hover`] = alpha(hex, 0.22);
    out[`--mantine-color-${name}-outline-hover`] = alpha(hex, 0.08);
  }
  return out;
}

export const appCssVariablesResolver: CSSVariablesResolver = (theme) => {
  const base = defaultCssVariablesResolver(theme);

  return {
    variables: {
      ...base.variables,
    },
    light: {
      ...base.light,
      '--mantine-color-body': lightTokens.bg,
      '--mantine-color-text': lightTokens.text,
      '--mantine-color-dimmed': lightTokens.textMuted,
      '--mantine-color-default': lightTokens.surface,
      '--mantine-color-default-hover': '#f4f6f8',
      '--mantine-color-default-color': lightTokens.text,
      '--mantine-color-default-border': lightTokens.border,
      '--mantine-color-bright': lightTokens.text,
      '--app-bg': lightTokens.bg,
      '--app-surface': lightTokens.surface,
      '--app-surface-raised': lightTokens.surfaceRaised,
      '--app-header': lightTokens.header,
      '--app-text': lightTokens.text,
      '--app-text-muted': lightTokens.textMuted,
      '--app-border': lightTokens.border,
      '--app-border-subtle': lightTokens.borderSubtle,
      '--chart-text': lightTokens.chartText,
      '--chart-grid': lightTokens.chartGrid,
      '--chart-panel': lightTokens.chartPanel,
      '--background': lightTokens.bg,
      '--foreground': lightTokens.text,
      '--surface': lightTokens.surface,
    },
    dark: {
      ...base.dark,
      ...softVariantVariables(theme.other?.softVariantText),
      '--mantine-color-body': darkTokens.bg,
      '--mantine-color-text': darkTokens.text,
      '--mantine-color-dimmed': darkTokens.textMuted,
      '--mantine-color-default': darkTokens.surface,
      '--mantine-color-default-hover': darkTokens.surfaceRaised,
      '--mantine-color-default-color': darkTokens.text,
      '--mantine-color-default-border': darkTokens.border,
      '--mantine-color-bright': darkTokens.text,
      '--mantine-color-anchor': darkTokens.accent,
      '--app-bg': darkTokens.bg,
      '--app-surface': darkTokens.surface,
      '--app-surface-raised': darkTokens.surfaceRaised,
      '--app-header': darkTokens.header,
      '--app-text': darkTokens.text,
      '--app-text-muted': darkTokens.textMuted,
      '--app-border': darkTokens.border,
      '--app-border-subtle': darkTokens.borderSubtle,
      '--chart-text': darkTokens.chartText,
      '--chart-grid': darkTokens.chartGrid,
      '--chart-panel': darkTokens.chartPanel,
      '--chart-tooltip-bg': darkTokens.chartTooltipBg,
      '--app-accent': darkTokens.accent,
      '--app-accent-hover': darkTokens.accentHover,
      '--app-card-shadow': darkTokens.cardShadow,
      '--background': darkTokens.bg,
      '--foreground': darkTokens.text,
      '--surface': darkTokens.surface,
    },
  };
};
