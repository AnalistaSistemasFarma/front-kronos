import { mantineTupleFromHex, toCustomPaletteKey, tuneAccent } from '../theme/customPalette';
import { instanceBrand } from './config';

/**
 * Colors of the installation brand. The primary color paints backgrounds and
 * accents. Buttons carry white text, so their color is the secondary (or the
 * primary) darkened only until it reaches WCAG AA (4.5:1) against white.
 */
export function brandButtonColor(): string | null {
  const colors = instanceBrand()?.colors;
  return colors ? tuneAccent(colors.secondary ?? colors.primary, '#ffffff', 'light') : null;
}

/** Palette key that replaces the standard one, or null without a brand. */
export function brandPaletteKey(): string | null {
  const colors = instanceBrand()?.colors;
  return colors ? toCustomPaletteKey(colors.primary, brandButtonColor()) : null;
}

/** Shades 50 to 950 of the brand, in the order of the Tailwind `blue` scale. */
const TAILWIND_STEPS = [50, 100, 200, 300, 400, 500, 600, 700, 800, 900];

/** Scale with the exact button color at index 6; the shades above it are darker. */
export function brandScale() {
  const button = brandButtonColor();
  return button ? mantineTupleFromHex(button) : null;
}

/** CSS that turns the fixed blue utilities into the brand scale. Empty without a brand. */
export function brandCss(): string {
  const scale = brandScale();
  if (!scale) return '';
  const lines = TAILWIND_STEPS.map((step, index) => `--color-blue-${step}:${scale[index]};`);
  return `:root{${lines.join('')}--color-blue-950:${scale[9]};}`;
}

/** Two-tone gradient of the main button, both ends readable with white text. */
export function brandGradient(standard: string): string {
  const scale = brandScale();
  return scale ? `linear-gradient(135deg, ${scale[8]} 0%, ${scale[6]} 100%)` : standard;
}

export function brandColor(standard: string): string {
  return brandButtonColor() ?? standard;
}
