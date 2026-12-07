import { describe, expect, it } from 'vitest';
import { mantineTupleFromHex, toCustomPaletteKey } from '../customPalette';
import { buildDarkTheme, buildLightTheme } from '../mantineTheme';
import { paletteSecondaryHex, resolvePrimaryColor } from '../palettes';

/** Same rule as hooks/useSoftAccentColor: secondary when the free theme has one, else gray. */
function softAccentFor(key: string, mode: 'light' | 'dark'): 'secondary' | 'gray' {
  return paletteSecondaryHex(key, mode) ? 'secondary' : 'gray';
}

function resolve(theme: ReturnType<typeof buildLightTheme>, variant: string, color?: string) {
  return theme.variantColorResolver!({
    theme,
    variant,
    color,
    autoContrast: true,
  } as never);
}

describe('color secundario en Mantine', () => {
  const key = toCustomPaletteKey('#7a1f3d', '#d6336c')!;
  const primary = resolvePrimaryColor(key);
  const secondaryHex = paletteSecondaryHex(key, 'light')!;
  const theme = buildLightTheme(primary, mantineTupleFromHex('#7a1f3d'), mantineTupleFromHex(secondaryHex));

  it('crea la escala secondary con el hex elegido en el tono 6', () => {
    expect(primary).toBe('custom');
    expect(secondaryHex).toBe('#d6336c');
    expect(theme.colors?.secondary?.[6]).toBe('#d6336c');
    expect(typeof theme.variantColorResolver).toBe('function');
  });

  it('light/outline/subtle sin color (o con primary) usan secondary', () => {
    for (const variant of ['light', 'outline', 'subtle'] as const) {
      const sinColor = resolve(theme, variant);
      const conPrimary = resolve(theme, variant, 'custom');
      // Mantine emits CSS vars of the secondary scale (not the wine primary).
      expect(String(sinColor.color), variant).toMatch(/secondary/i);
      expect(String(conPrimary.color), variant).toMatch(/secondary/i);
      expect(String(sinColor.color), variant).not.toMatch(/custom/i);
    }
  });

  it('filled sigue en el principal aunque no pase color', () => {
    const filled = resolve(theme, 'filled');
    const bg = String(filled.background ?? filled.color);
    expect(bg).toMatch(/custom/i);
    expect(bg).not.toMatch(/secondary/i);
  });

  it('color explícito (gray/blue) no se reescribe', () => {
    const gray = resolve(theme, 'subtle', 'gray');
    const blue = resolve(theme, 'outline', 'blue');
    expect(String(gray.color)).toMatch(/gray/i);
    expect(String(blue.color)).toMatch(/blue/i);
    expect(String(gray.color)).not.toMatch(/secondary/i);
    expect(String(blue.color)).not.toMatch(/secondary/i);
  });

  it('sin secundario no hay escala ni resolver', () => {
    const solo = buildLightTheme('custom', mantineTupleFromHex('#7a1f3d'));
    expect(solo.colors?.secondary).toBeUndefined();
    expect(solo.variantColorResolver).toBeUndefined();
  });

  it('en oscuro también monta secondary', () => {
    const darkSec = paletteSecondaryHex(key, 'dark')!;
    const dark = buildDarkTheme(
      primary,
      mantineTupleFromHex('#7a1f3d'),
      undefined,
      mantineTupleFromHex(darkSec),
    );
    expect(dark.colors?.secondary?.[6]).toBe(darkSec);
    const outline = resolve(dark, 'outline');
    expect(outline.color).toBeTruthy();
  });

  it('useSoftAccentColor: secondary solo si la paleta libre trae secundario', () => {
    expect(softAccentFor(key, 'light')).toBe('secondary');
    expect(softAccentFor('custom:#7a1f3d', 'light')).toBe('gray');
    expect(softAccentFor('gss', 'light')).toBe('gray');
  });
});
