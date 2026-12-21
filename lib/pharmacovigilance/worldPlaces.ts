import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

/**
 * Cities and towns of the whole world for the public vigilance forms when the country is «Otro» (or any
 * country without its own list). Too big for the browser (~150 000 places): the server loads it once and
 * answers searches (app/api/public/places). Source: GeoNames cities1000 (CC BY 4.0), built by
 * scripts/pharmacovigilance/build-world-places.mjs into data/pharmacovigilance/world-places.json.gz as
 * [[name, region, country], ...] sorted by population (largest first).
 * Without the file the search answers «not available» and the form keeps the free text field.
 */

export type WorldPlace = [string, string, string];

export const WORLD_PLACES_FILE = path.join(process.cwd(), 'data', 'pharmacovigilance', 'world-places.json.gz');

const fold = (s: string) =>
  s
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();

let cache: { list: WorldPlace[]; folded: string[] } | null | undefined;

/** Loads the list once per process; null when the data file is not installed. */
export function loadWorldPlaces(file = WORLD_PLACES_FILE): { list: WorldPlace[]; folded: string[] } | null {
  if (cache !== undefined) return cache;
  try {
    if (!fs.existsSync(file)) {
      cache = null;
      return cache;
    }
    const list = JSON.parse(zlib.gunzipSync(fs.readFileSync(file)).toString('utf8')) as WorldPlace[];
    cache = { list, folded: list.map((p) => fold(p[0])) };
  } catch (err) {
    console.error('World places could not be loaded:', err instanceof Error ? err.message : err);
    cache = null;
  }
  return cache;
}

/** Only for tests. */
export function resetWorldPlacesCache(): void {
  cache = undefined;
}

export type WorldPlaceMatch = { name: string; region: string; country: string; label: string };

/**
 * Accent-insensitive search: names starting with the query first (largest places first, as the list is
 * sorted by population), then names containing it.
 */
export function searchWorldPlaces(
  data: { list: WorldPlace[]; folded: string[] },
  query: string,
  limit = 15
): WorldPlaceMatch[] {
  const q = fold(query);
  if (q.length < 2) return [];
  const prefix: number[] = [];
  const contains: number[] = [];
  for (let i = 0; i < data.list.length; i++) {
    const name = data.folded[i];
    if (name.startsWith(q)) {
      prefix.push(i);
      if (prefix.length >= limit) break;
    } else if (contains.length < limit && name.includes(q)) {
      contains.push(i);
    }
  }
  return [...prefix, ...contains].slice(0, limit).map((i) => {
    const [name, region, country] = data.list[i];
    const where = [region, country].filter(Boolean).join(', ');
    return { name, region, country, label: where ? `${name} (${where})` : name };
  });
}
