/**
 * Municipalities/cities per country for the public pharmacovigilance form. Pure: the lists are static
 * JSON files under public/pharmacovigilance/places/<ISO2>.json ([[name, region], ...], GeoNames CC BY 4.0)
 * fetched by the browser only after a country is chosen.
 */

export type PlaceTuple = [string, string];

export type PlaceMatch = { name: string; region: string; label: string };

const fold = (s: string) =>
  s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();

/** Country labels of the form (folded) → ISO 3166-1 alpha-2. «Otro» has no list. */
export const COUNTRY_ISO: Readonly<Record<string, string>> = {
  bolivia: 'BO',
  chile: 'CL',
  'costa rica': 'CR',
  colombia: 'CO',
  ecuador: 'EC',
  'el salvador': 'SV',
  guatemala: 'GT',
  honduras: 'HN',
  mexico: 'MX',
  nicaragua: 'NI',
  panama: 'PA',
  peru: 'PE',
  uruguay: 'UY',
  venezuela: 'VE',
};

/** ISO code of a country label (accent/case-insensitive), or null (e.g. «Otro»). */
export function countryIso(countryLabel: string | null | undefined): string | null {
  return COUNTRY_ISO[fold(countryLabel ?? '')] ?? null;
}

/** URL of the static list for a country label, or null when there is none. */
export function placesUrl(countryLabel: string | null | undefined): string | null {
  const iso = countryIso(countryLabel);
  return iso ? `/pharmacovigilance/places/${iso}.json` : null;
}

/**
 * Accent-insensitive search: names starting with the query first, then names or «name, region»
 * containing it. Keeps the list order (already sorted) inside each group.
 */
export function searchPlaces(list: PlaceTuple[], query: string, limit = 20): PlaceMatch[] {
  const q = fold(query);
  if (!q) return [];
  const prefix: PlaceTuple[] = [];
  const contains: PlaceTuple[] = [];
  for (const item of list) {
    const name = fold(item[0]);
    if (name.startsWith(q)) prefix.push(item);
    else if (name.includes(q) || fold(`${item[0]}, ${item[1]}`).includes(q)) contains.push(item);
    if (prefix.length >= limit) break;
  }
  return [...prefix, ...contains].slice(0, limit).map(([name, region]) => ({
    name,
    region,
    label: region ? `${name} (${region})` : name,
  }));
}
