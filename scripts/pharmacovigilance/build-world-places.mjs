#!/usr/bin/env node
/**
 * Builds data/pharmacovigilance/world-places.json.gz (cities and towns of the whole world) for the public
 * vigilance forms when the country is «Otro». Source: GeoNames, CC BY 4.0 (same as the per-country lists in
 * public/pharmacovigilance/places).
 *
 * Usage (needs internet once; the output file is committed):
 *   1. Download from https://download.geonames.org/export/dump/ into one folder:
 *        cities1000.zip (unzip it: cities1000.txt), countryInfo.txt, admin1CodesASCII.txt
 *   2. node scripts/pharmacovigilance/build-world-places.mjs <folder>
 *
 * Output: [[name, region, country], ...] sorted by population, largest first (gzip).
 */
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

/** Spanish country names for the countries most likely to appear; the rest keep the GeoNames name. */
const COUNTRY_ES = {
  US: 'Estados Unidos', ES: 'España', BR: 'Brasil', AR: 'Argentina', PY: 'Paraguay', DO: 'República Dominicana',
  CU: 'Cuba', PR: 'Puerto Rico', DE: 'Alemania', FR: 'Francia', IT: 'Italia', GB: 'Reino Unido', CA: 'Canadá',
  PT: 'Portugal', CN: 'China', JP: 'Japón', IN: 'India', CH: 'Suiza', BE: 'Bélgica', NL: 'Países Bajos',
};

export function parseCountries(text) {
  const map = new Map();
  for (const line of text.split('\n')) {
    if (!line || line.startsWith('#')) continue;
    const cols = line.split('\t');
    if (cols[0] && cols[4]) map.set(cols[0], COUNTRY_ES[cols[0]] ?? cols[4]);
  }
  return map;
}

export function parseAdmin1(text) {
  const map = new Map();
  for (const line of text.split('\n')) {
    const cols = line.split('\t');
    if (cols[0] && cols[1]) map.set(cols[0], cols[1]);
  }
  return map;
}

/** cities1000.txt columns: 1 name, 8 country code, 10 admin1 code, 14 population. */
export function buildWorldPlaces(citiesText, countries, admin1) {
  const rows = [];
  const seen = new Set();
  for (const line of citiesText.split('\n')) {
    const cols = line.split('\t');
    if (cols.length < 15) continue;
    const name = cols[1].trim();
    const cc = cols[8];
    if (!name || !cc) continue;
    const region = admin1.get(`${cc}.${cols[10]}`) ?? '';
    const country = countries.get(cc) ?? cc;
    const key = `${name}|${region}|${country}`.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    rows.push({ name, region, country, population: Number(cols[14]) || 0 });
  }
  rows.sort((a, b) => b.population - a.population || a.name.localeCompare(b.name));
  return rows.map((r) => [r.name, r.region, r.country]);
}

function main() {
  const dir = process.argv[2];
  if (!dir) {
    console.error('Usage: node scripts/pharmacovigilance/build-world-places.mjs <folder with cities1000.txt, countryInfo.txt, admin1CodesASCII.txt>');
    process.exit(1);
  }
  const read = (f) => fs.readFileSync(path.join(dir, f), 'utf8');
  const list = buildWorldPlaces(read('cities1000.txt'), parseCountries(read('countryInfo.txt')), parseAdmin1(read('admin1CodesASCII.txt')));
  const out = path.join(process.cwd(), 'data', 'pharmacovigilance', 'world-places.json.gz');
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, zlib.gzipSync(Buffer.from(JSON.stringify(list)), { level: 9 }));
  console.log(`${list.length} places written to ${out}`);
}

if (import.meta.url === `file://${process.argv[1]}`) main();
