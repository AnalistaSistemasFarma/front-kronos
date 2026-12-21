import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { afterEach, describe, expect, it } from 'vitest';
import { loadWorldPlaces, resetWorldPlacesCache, searchWorldPlaces, type WorldPlace } from '../worldPlaces';
import { buildWorldPlaces, parseAdmin1, parseCountries } from '../../../scripts/pharmacovigilance/build-world-places.mjs';

// World cities for the vigilance forms when the country is «Otro» (2026-12-21).

const list: WorldPlace[] = [
  ['Madrid', 'Madrid', 'España'],
  ['São Paulo', 'São Paulo', 'Brasil'],
  ['Miami', 'Florida', 'Estados Unidos'],
  ['Santa Marta', '', 'Colombia'],
];
const data = { list, folded: list.map((p) => p[0].normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()) };

afterEach(() => resetWorldPlacesCache());

describe('searchWorldPlaces', () => {
  it('ignores accents and case, prefix matches first', () => {
    expect(searchWorldPlaces(data, 'sao').map((p) => p.name)).toEqual(['São Paulo']);
    expect(searchWorldPlaces(data, 'MI')[0]).toEqual({ name: 'Miami', region: 'Florida', country: 'Estados Unidos', label: 'Miami (Florida, Estados Unidos)' });
    expect(searchWorldPlaces(data, 'mar').map((p) => p.name)).toEqual(['Santa Marta']);
    expect(searchWorldPlaces(data, 'm')).toEqual([]);
  });
});

describe('loadWorldPlaces', () => {
  it('returns null without the data file and loads the gzip file when present', () => {
    expect(loadWorldPlaces(path.join(os.tmpdir(), 'no-such-world-places.json.gz'))).toBeNull();
    resetWorldPlacesCache();
    const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'wp-')), 'w.json.gz');
    fs.writeFileSync(file, zlib.gzipSync(Buffer.from(JSON.stringify(list))));
    expect(loadWorldPlaces(file)?.list).toHaveLength(4);
  });
});

describe('build-world-places', () => {
  it('builds [[name, region, country]] sorted by population without duplicates', () => {
    const cities = [
      ['1', 'Small Town', 'Small Town', '', '0', '0', 'P', 'PPL', 'US', '', 'FL', '', '', '', '1500'],
      ['2', 'Miami', 'Miami', '', '0', '0', 'P', 'PPL', 'US', '', 'FL', '', '', '', '440000'],
      ['3', 'Miami', 'Miami', '', '0', '0', 'P', 'PPL', 'US', '', 'FL', '', '', '', '440000'],
    ]
      .map((c) => c.join('\t'))
      .join('\n');
    const countries = parseCountries('#ISO\tISO3\tnum\tfips\tCountry\nUS\tUSA\t840\tUS\tUnited States\nZZ\tZZZ\t0\tZZ\tZedland\n');
    const admin1 = parseAdmin1('US.FL\tFlorida\tFlorida\t1\n');
    expect(buildWorldPlaces(cities, countries, admin1)).toEqual([
      ['Miami', 'Florida', 'Estados Unidos'],
      ['Small Town', 'Florida', 'Estados Unidos'],
    ]);
    expect(countries.get('ZZ')).toBe('Zedland');
  });
});
