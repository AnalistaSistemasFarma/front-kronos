#!/usr/bin/env node
/**
 * Builds lib/theme/googleFonts.json, the allow list of Google Fonts families that a person
 * can pick in the profile. Run it by hand when the list must be refreshed:
 *
 *   node scripts/ui-fonts/build-catalog.mjs [metadata.json]
 *
 * A family enters the list only if it is open source, has the latin subset (accents, ñ) and
 * has both the normal (400) and the bold (700) weight.
 * Row: [family, category, variable, weightMask]
 *   category    s sans serif, r serif, m monospace, d display, h handwriting
 *   variable    1 when one file covers the whole weight range
 *   weightMask  1=300, 2=500, 4=600, 8=800, 16=900 (400 and 700 are always there)
 */
import { readFileSync, writeFileSync } from 'node:fs';

const CATEGORY = { 'Sans Serif': 's', Serif: 'r', Monospace: 'm', Display: 'd', Handwriting: 'h' };
const WEIGHT_BITS = { 300: 1, 500: 2, 600: 4, 800: 8, 900: 16 };
const OUTPUT = new URL('../../lib/theme/googleFonts.json', import.meta.url);

const raw = process.argv[2]
  ? readFileSync(process.argv[2], 'utf8')
  : await (await fetch('https://fonts.google.com/metadata/fonts')).text();
const { familyMetadataList: families } = JSON.parse(raw.slice(raw.indexOf('{')));

const rows = families
  .filter(
    (f) =>
      f.subsets.includes('latin') &&
      f.fonts['400'] &&
      f.fonts['700'] &&
      !(f.isNoto && !['', 'Latn'].includes(f.primaryScript ?? '')) &&
      !f.isBrandFont &&
      f.isOpenSource &&
      /^[A-Za-z0-9 ]{1,40}$/.test(f.family)
  )
  .sort((a, b) => a.popularity - b.popularity)
  .map((f) => {
    const axis = f.axes.find((a) => a.tag === 'wght');
    const variable = Boolean(axis && axis.min <= 400 && axis.max >= 700);
    const has = (w) => (variable ? axis.min <= w && w <= axis.max : Boolean(f.fonts[w]));
    const mask = Object.entries(WEIGHT_BITS).reduce((sum, [w, bit]) => sum + (has(Number(w)) ? bit : 0), 0);
    return [f.family, CATEGORY[f.category], variable ? 1 : 0, mask];
  });

writeFileSync(OUTPUT, `[\n${rows.map((r) => JSON.stringify(r)).join(',\n')}\n]\n`);
console.log(`${rows.length} families of ${families.length}`);
