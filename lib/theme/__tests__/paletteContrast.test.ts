import { describe, expect, it } from 'vitest';
import { contrastRatio } from '../contrast';
import {
  appearanceFromColors,
  appearanceFromHex,
  isCustomPaletteKey,
  mantineTupleFromHex,
  toCustomPaletteKey,
} from '../customPalette';
import {
  getPaletteAppearance,
  isValidPaletteKey,
  paletteCustomHex,
  paletteSecondaryHex,
  PALETTES,
  PALETTE_APPEARANCE,
  resolvePrimaryColor,
  type PaletteMode,
} from '../palettes';
import { DUO_PALETTES } from '../duoPalettes';
import { darkTokens, lightTokens } from '../tokens';

const WCAG_AA = 4.5;
const MODES: PaletteMode[] = ['light', 'dark'];

describe('paletas de color — accesibilidad WCAG AA', () => {
  it('toda paleta del catálogo tiene apariencia light y dark', () => {
    for (const p of PALETTES) {
      expect(PALETTE_APPEARANCE[p.key]).toBeDefined();
      expect(PALETTE_APPEARANCE[p.key].light).toBeDefined();
      expect(PALETTE_APPEARANCE[p.key].dark).toBeDefined();
    }
  });

  for (const p of PALETTES) {
    for (const mode of MODES) {
      it(`${p.key} (${mode}): acento contra fondo >= 4.5:1`, () => {
        const vars = PALETTE_APPEARANCE[p.key][mode];
        const ratio = contrastRatio(vars.accent, vars.bg);
        expect(
          ratio,
          `${p.key}/${mode} acento ${vars.accent} sobre ${vars.bg} = ${ratio.toFixed(2)}:1`,
        ).toBeGreaterThanOrEqual(WCAG_AA);
      });
    }
  }

  it('sanity: la utilidad de contraste calcula negro/blanco = 21:1', () => {
    expect(contrastRatio('#000000', '#ffffff')).toBeCloseTo(21, 0);
  });
});

describe('combinaciones de dos tonos (fondo pastel)', () => {
  it('son claves válidas, usan la tupla custom con su tono fuerte y tienen apariencia', () => {
    for (const d of DUO_PALETTES) {
      expect(isValidPaletteKey(d.key)).toBe(true);
      expect(resolvePrimaryColor(d.key)).toBe('custom');
      expect(paletteCustomHex(d.key)).toBe(d.accent);
      expect(PALETTE_APPEARANCE[d.key]).toBeDefined();
    }
    expect(paletteCustomHex('gss')).toBeNull();
  });

  it('el fondo claro es el pastel y las tarjetas no son blancas', () => {
    for (const d of DUO_PALETTES) {
      const light = getPaletteAppearance(d.key, 'light');
      expect(light.bg).toBe(d.pastel);
      expect(light.surface.toLowerCase()).not.toBe('#ffffff');
    }
  });

  for (const d of DUO_PALETTES) {
    for (const mode of MODES) {
      it(`${d.key} (${mode}): acento y texto legibles (>= 4.5:1)`, () => {
        const vars = getPaletteAppearance(d.key, mode);
        const tokens = mode === 'light' ? lightTokens : darkTokens;
        expect(contrastRatio(vars.accent, vars.bg), `acento ${vars.accent} / ${vars.bg}`).toBeGreaterThanOrEqual(WCAG_AA);
        expect(contrastRatio(tokens.text, vars.bg)).toBeGreaterThanOrEqual(WCAG_AA);
        expect(contrastRatio(tokens.text, vars.surface)).toBeGreaterThanOrEqual(WCAG_AA);
        expect(contrastRatio(tokens.textMuted, vars.bg), `texto secundario sobre ${vars.bg}`).toBeGreaterThanOrEqual(WCAG_AA);
      });
    }
  }
});

describe('paleta personalizada', () => {
  it('acepta claves custom:#rrggbb y las rechaza si son inválidas', () => {
    expect(isCustomPaletteKey('custom:#2563eb')).toBe(true);
    expect(isValidPaletteKey('custom:#2563eb')).toBe(true);
    expect(isValidPaletteKey('custom:#fff')).toBe(false);
    expect(isValidPaletteKey('custom:blue')).toBe(false);
    expect(toCustomPaletteKey('#1A2B3C')).toBe('custom:#1a2b3c');
    expect(resolvePrimaryColor('custom:#2563eb')).toBe('custom');
  });

  it('acepta principal + secundario y conserva compatibilidad con un solo color', () => {
    expect(isValidPaletteKey('custom:#111111:#f3efe7')).toBe(true);
    expect(isValidPaletteKey('custom:#111111:#fff')).toBe(false);
    expect(toCustomPaletteKey('#111111', '#F3EFE7')).toBe('custom:#111111:#f3efe7');
    expect(toCustomPaletteKey('#111111', null)).toBe('custom:#111111');
    expect(paletteCustomHex('custom:#111111:#f3efe7')).toBe('#111111');
  });

  it('un negro queda neutro: ni el fondo ni las tarjetas se vuelven azules', () => {
    for (const mode of MODES) {
      const v = getPaletteAppearance('custom:#000000', mode);
      for (const c of [v.bg, v.surface, v.surfaceRaised, v.header, v.text ?? '', v.textMuted ?? '', v.border ?? '']) {
        const hex = c.startsWith('#') && c.length >= 7 ? c : null;
        if (!hex) continue;
        const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
        expect(Math.max(r, g, b) - Math.min(r, g, b), `${mode} ${c} debe ser gris`).toBeLessThanOrEqual(2);
      }
    }
    // Dark mode with black: a near-black page, not navy.
    expect(contrastRatio(getPaletteAppearance('custom:#000000', 'dark').bg, '#000000')).toBeLessThan(1.3);
    expect(getPaletteAppearance('custom:#000000', 'dark').border).toBeTruthy();
  });

  it('el color principal se respeta tal cual si ya se lee', () => {
    expect(getPaletteAppearance('custom:#111111', 'light').accent).toBe('#111111');
    expect(getPaletteAppearance('custom:#7a1f3d:#f6e9ee', 'light').accent).toBe('#7a1f3d');
  });

  it('el secundario es un acento: no cambia el fondo, que sale del principal', () => {
    for (const mode of MODES) {
      const withSecondary = getPaletteAppearance('custom:#7a1f3d:#d6336c', mode);
      const mainOnly = getPaletteAppearance('custom:#7a1f3d', mode);
      expect(withSecondary.bg).toBe(mainOnly.bg);
      expect(withSecondary.surface).toBe(mainOnly.surface);
      expect(withSecondary.accent).toBe(mainOnly.accent);
    }
    // Same hue as the chosen secondary (only lightness may move for text readability).
    expect(getPaletteAppearance('custom:#7a1f3d:#d6336c', 'light').accentSecondary).not.toBe(
      getPaletteAppearance('custom:#7a1f3d:#d6336c', 'light').accent,
    );
  });

  it('el color de los botones secundarios es el secundario elegido (o legible en oscuro)', () => {
    expect(paletteSecondaryHex('custom:#7a1f3d:#d6336c', 'light')).toBe('#d6336c');
    expect(paletteSecondaryHex('custom:#7a1f3d', 'light')).toBeNull();
    const darkBlack = paletteSecondaryHex('custom:#111111:#000000', 'dark')!;
    expect(contrastRatio(darkBlack, getPaletteAppearance('custom:#111111:#000000', 'dark').bg)).toBeGreaterThanOrEqual(3);
  });

  const pairs: [string, string | null][] = [
    ['#111111', '#6b7280'],
    ['#2b2b2b', '#b8860b'],
    ['#fef08a', '#ff0000'],
    ['#3b5bdb', '#1098ad'],
    ['#ffffff', '#000000'],
    ['#22c55e', null],
  ];
  for (const [main, second] of pairs) {
    for (const mode of MODES) {
      it(`${main}${second ? ` + ${second}` : ''} (${mode}): texto y acento legibles`, () => {
        const v = appearanceFromColors(main, second)[mode];
        expect(contrastRatio(v.accent, v.bg)).toBeGreaterThanOrEqual(WCAG_AA);
        expect(contrastRatio(v.accentSecondary!, v.bg)).toBeGreaterThanOrEqual(WCAG_AA);
        expect(contrastRatio(v.text!, v.bg)).toBeGreaterThanOrEqual(WCAG_AA);
        expect(contrastRatio(v.text!, v.surface)).toBeGreaterThanOrEqual(WCAG_AA);
        expect(contrastRatio(v.textMuted!, v.bg)).toBeGreaterThanOrEqual(WCAG_AA);
      });
    }
  }

  it('la escala de botones tiene el color exacto en el tono 6', () => {
    expect(mantineTupleFromHex('#111111')[6]).toBe('#111111');
  });

  const samples = ['#2563eb', '#fef08a', '#111827', '#dc2626', '#22c55e'];

  for (const hex of samples) {
    for (const mode of MODES) {
      it(`${hex} (${mode}): acento contra fondo >= 4.5:1`, () => {
        const vars = appearanceFromHex(hex)[mode];
        const ratio = contrastRatio(vars.accent, vars.bg);
        expect(
          ratio,
          `${hex}/${mode} acento ${vars.accent} sobre ${vars.bg} = ${ratio.toFixed(2)}:1`,
        ).toBeGreaterThanOrEqual(WCAG_AA);
        expect(getPaletteAppearance(`custom:${hex.toLowerCase()}`, mode)).toEqual(vars);
      });
    }
  }
});
