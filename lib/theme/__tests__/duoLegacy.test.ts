import { describe, expect, it } from 'vitest';
import { PALETTE_APPEARANCE, paletteButtonHex } from '../palettes';
import { DUO_PALETTES, duoMantineTuple } from '../duoPalettes';

/*
 * Two-tone palettes must keep their original tones (2026-12-07): the free color theme rewrite
 * changed them by accident (wine-colored dark page, darker buttons). Reference values come from
 * the code before that rewrite (commit aa5843e4).
 */
describe('two-tone palettes keep their original colors', () => {
  it('Coral dark mode: navy page with a coral tint, light coral accent', () => {
    expect(PALETTE_APPEARANCE['duo-coral'].dark).toEqual({
      bg: '#2e2031',
      surface: '#3a2a40',
      surfaceRaised: '#44334e',
      header: '#291c28',
      accent: '#d76f7a',
      accentHover: '#dd838d',
    });
  });

  it('Coral light accent stays the tuned one', () => {
    expect(PALETTE_APPEARANCE['duo-coral'].light.accent).toBe('#a72f3b');
  });

  it('keeps the original Mantine scale and not the exact-color one', () => {
    expect(duoMantineTuple('#b3323f')[8]).toBe('#58181f');
    for (const d of DUO_PALETTES) {
      expect(paletteButtonHex(d.key, 'light')).toBeNull();
      expect(paletteButtonHex(d.key, 'dark')).toBeNull();
    }
  });
});
