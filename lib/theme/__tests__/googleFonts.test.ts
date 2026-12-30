import { runInNewContext } from 'node:vm';
import { describe, expect, it, vi } from 'vitest';
import { buildInitScript } from '../../../components/theme/ThemeInitScript';
import { GOOGLE_FONTS, findGoogleFont, googlePaint, isAllowedFontKey, isDecorative, searchGoogleFonts } from '../fontCatalog';
import { faceCss, FONT_PAINT_STORAGE_KEY, paintStack, readStoredPaint, type FontPaint } from '../fontPaint';
import { FONT_STACKS, FONT_STORAGE_KEY, isValidFontKey } from '../fonts';
import { fontKeyOf, levelsFor, nearestLevel, parseFontKey, scaleFor, weightsFromMask } from '../fontWeights';

describe('Font key', () => {
  it('reads the family and the level, and writes the same text back', () => {
    expect(parseFontKey('google:Open Sans@500')).toEqual({ base: 'google:Open Sans', family: 'Open Sans', level: 500 });
    expect(parseFontKey('sapsend')).toEqual({ base: 'sapsend', family: null, level: 400 });
    expect(fontKeyOf('google:Lato', 300)).toBe('google:Lato@300');
    expect(fontKeyOf('google:Lato', 400)).toBe('google:Lato');
  });

  it('refuses other shapes, unknown families and unknown built-in names', () => {
    for (const key of [
      'google:', 'google:Lato@700', 'google:Lato@4000', 'google:Lato"', 'google:Lato;}', 'google:../etc',
      'google:https://x.test/a', 'google:No Such Font', 'nothing', 'sistema@', '', null, 5,
    ]) {
      expect(isAllowedFontKey(key), String(key)).toBe(false);
    }
    expect(isAllowedFontKey('google:Montserrat@600')).toBe(true);
    expect(isAllowedFontKey('sistema@500')).toBe(true);
    // The browser accepts the shape without loading the list.
    expect(isValidFontKey('google:Montserrat')).toBe(true);
  });
});

describe('Weights', () => {
  it('offers a level only when a bold stands out at least 200 above it', () => {
    expect(levelsFor([300, 400, 500, 600, 700, 800, 900])).toEqual([300, 400, 500, 600]);
    expect(levelsFor([300, 400, 500, 600, 700])).toEqual([300, 400, 500]);
    expect(levelsFor([400, 700])).toEqual([400]);
  });

  it('uses the nearest level when the family does not have the wished one', () => {
    expect(nearestLevel([300, 400], 600)).toBe(400);
    expect(nearestLevel([300, 400, 500], 500)).toBe(500);
  });

  it('keeps headings heavier than the body in every family and level', () => {
    for (const row of GOOGLE_FONTS) {
      const weights = weightsFromMask(row[3]);
      for (const level of levelsFor(weights)) {
        const scale = scaleFor(weights, level, !row[2]);
        expect(scale.title - scale.body, `${row[0]} ${level}`).toBeGreaterThanOrEqual(200);
        for (const weight of Object.values(scale)) expect(weights).toContain(weight);
      }
    }
  });
});

describe('Catalogue', () => {
  it('has names that are safe in CSS and in an address, without repeats', () => {
    expect(GOOGLE_FONTS.length).toBeGreaterThan(600);
    expect(new Set(GOOGLE_FONTS.map((r) => r[0])).size).toBe(GOOGLE_FONTS.length);
    for (const [family] of GOOGLE_FONTS) expect(isAllowedFontKey(`google:${family}`), family).toBe(true);
  });

  it('finds without accents or capitals and puts the names that start with the text first', () => {
    expect(searchGoogleFonts('  MONTSÉ', 'all')[0][0]).toBe('Montserrat');
    const names = searchGoogleFonts('sans', 'all').map((r) => r[0].toLowerCase());
    const firstOther = names.findIndex((n) => !n.startsWith('sans'));
    expect(names.slice(firstOther).every((n) => !n.startsWith('sans'))).toBe(true);
    expect(searchGoogleFonts('zzzz', 'all')).toEqual([]);
  });

  it('shows decorative families only by name or with their own filter', () => {
    expect(searchGoogleFonts('', 'all').some(isDecorative)).toBe(false);
    expect(searchGoogleFonts('', 'h').every((r) => r[1] === 'h')).toBe(true);
    const decorative = GOOGLE_FONTS.find(isDecorative)!;
    expect(searchGoogleFonts(decorative[0], 'all')).toContain(decorative);
  });
});

describe('First paint', () => {
  function run(pathname: string, { key, stored, server = null }: { key?: string; stored?: unknown; server?: FontPaint | null }) {
    const props = new Map<string, string>();
    const attrs = new Map<string, string>();
    const styles: { id?: string; textContent?: string }[] = [];
    const store = new Map<string, string>();
    if (key) store.set(FONT_STORAGE_KEY, key);
    if (stored) store.set(FONT_PAINT_STORAGE_KEY, JSON.stringify(stored));
    runInNewContext(buildInitScript(server), {
      document: {
        documentElement: {
          style: { setProperty: (k: string, v: string) => props.set(k, v) },
          setAttribute: (k: string, v: string) => attrs.set(k, v),
          removeAttribute: (k: string) => attrs.delete(k),
          classList: { toggle: () => undefined, add: () => undefined },
        },
        createElement: () => ({
          setAttribute(_: string, id: string) {
            (this as { id?: string }).id = id;
          },
        }),
        head: { appendChild: (style: { id?: string }) => styles.push(style) },
      },
      location: { pathname },
      localStorage: { getItem: (k: string) => store.get(k) ?? null },
      window: { matchMedia: () => ({ matches: false }) },
    });
    return { props, attrs, styles };
  }
  const paint = (key: string) => ({ ...googlePaint(key)!, fallbackSize: 104.2 });

  it.each(['google:Montserrat@500', 'google:Lato', 'google:Merriweather@300'])(
    'writes for %s the same CSS as the application',
    (key) => {
      const stored = paint(key);
      const { props, attrs, styles } = run('/process/x', { key, stored });
      expect(props.get('--font-sans')).toBe(paintStack(stored));
      expect(styles.slice(0, stored.faces.length).map((s) => s.textContent)).toEqual(
        stored.faces.map(([file, weight]) => faceCss(stored.family!, file, weight))
      );
      expect(attrs.get('data-font')).toBe('google');
      expect(attrs.get('data-fw')).toBe(String(stored.weights![0]));
      expect(props.get('--fw-title')).toBe(String(stored.weights![3]));
    }
  );

  it('uses the server copy on a new device', () => {
    const { attrs, props } = run('/home', { server: googlePaint('google:Montserrat') });
    expect(attrs.get('data-font')).toBe('google');
    expect(props.get('--font-sans')).toContain('"Montserrat"');
  });

  it.each(['/', '/portal/x', '/elecciones', '/processes'])('does nothing in %s', (pathname) => {
    const { styles, attrs } = run(pathname, { key: 'google:Lato', stored: paint('google:Lato') });
    expect(styles).toEqual([]);
    expect(attrs.has('data-fw')).toBe(false);
  });

  it('ignores a stored copy that was changed by hand', () => {
    const good = paint('google:Lato');
    for (const bad of [
      { ...good, weights: ['400;}', 400, 700, 700] },
      { ...good, faces: [['../../x', '400']] },
      { ...good, faces: [['400', '400;src:url(https://x.test)']] },
      { ...good, family: 'Other' },
      { ...good, generic: 'serif;}' },
      { ...good, key: 'google:Other' },
    ]) {
      const { styles, attrs } = run('/process', { key: 'google:Lato', stored: bad });
      expect(styles).toEqual([]);
      expect(attrs.has('data-fw')).toBe(false);
    }
  });

  it('the page reads the stored copy with the same rules', () => {
    const good = paint('google:Lato');
    const builtIn = { ...good, key: 'sapsend@500', family: null, faces: [], weights: [500, 500, 700, 700] };
    const read = (key: string, stored: unknown) => {
      vi.stubGlobal('localStorage', { getItem: () => (typeof stored === 'string' ? stored : JSON.stringify(stored)) });
      return readStoredPaint(key);
    };
    try {
      expect(read('google:Lato', good)).toEqual(good);
      expect(read('sapsend@500', builtIn)).toEqual(builtIn);
      expect(read('google:Open Sans', good)).toBeNull();
      for (const bad of [
        '{', 'null', '7', '[]', {},
        { ...good, weights: ['400;}', 400, 700, 700] },
        { ...good, weights: null },
        { ...good, faces: undefined },
        { ...good, faces: [] },
        { ...good, faces: [null] },
        { ...good, faces: [['../../x', '400']] },
        { ...good, family: 'Other' },
        { ...good, generic: 'serif;}' },
        { ...good, fallbackSize: '100%' },
      ]) {
        expect(read('google:Lato', bad)).toBeNull();
      }
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('a built-in font with another weight changes only the weights', () => {
    const stored = { ...paint('google:Lato'), key: 'sapsend@500', family: null, faces: [], weights: [500, 500, 700, 700] };
    const { props, attrs, styles } = run('/process', { key: 'sapsend@500', stored });
    expect(props.get('--font-sans')).toBe(FONT_STACKS.sapsend);
    expect(attrs.get('data-font')).toBe('sapsend');
    expect(props.get('--fw-body')).toBe('500');
    expect(styles).toEqual([]);
  });

  it('the default font leaves the page as it always was', () => {
    const { props, attrs } = run('/process', { key: 'sistema' });
    expect([...props.keys()].filter((k) => k.startsWith('--fw') || k === '--font-amount')).toEqual([]);
    expect(attrs.has('data-fw')).toBe(false);
  });

  it('knows a variable and a static family', () => {
    expect(findGoogleFont('Montserrat')?.[2]).toBe(1);
    expect(findGoogleFont('Lato')?.[2]).toBe(0);
  });
});
