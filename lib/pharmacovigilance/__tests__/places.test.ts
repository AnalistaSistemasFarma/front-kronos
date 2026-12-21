import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { COUNTRY_ISO, countryIso, placesUrl, searchPlaces, type PlaceTuple } from '../places';

const load = (iso: string): PlaceTuple[] =>
  JSON.parse(readFileSync(join(process.cwd(), 'public', 'pharmacovigilance', 'places', `${iso}.json`), 'utf8'));

describe('pharmacovigilance places', () => {
  it('maps form country labels to ISO codes, accent and case insensitive', () => {
    expect(countryIso('México')).toBe('MX');
    expect(countryIso('mexico')).toBe('MX');
    expect(countryIso('PANAMÁ')).toBe('PA');
    expect(countryIso('Perú')).toBe('PE');
    expect(countryIso('Otro')).toBeNull();
    expect(countryIso(null)).toBeNull();
    expect(placesUrl('Colombia')).toBe('/pharmacovigilance/places/CO.json');
    expect(placesUrl('Otro')).toBeNull();
  });

  it('ranks prefix matches first and ignores accents', () => {
    const list: PlaceTuple[] = [
      ['Bogotá D.C.', 'Bogota D.C.'],
      ['Medellín', 'Antioquia'],
      ['San Pedro de los Milagros', 'Antioquia'],
      ['Pedraza', 'Magdalena'],
    ];
    expect(searchPlaces(list, 'medellin')[0]).toEqual({ name: 'Medellín', region: 'Antioquia', label: 'Medellín (Antioquia)' });
    expect(searchPlaces(list, 'ped').map((p) => p.name)).toEqual(['Pedraza', 'San Pedro de los Milagros']);
    expect(searchPlaces(list, 'antioquia').length).toBe(2);
    expect(searchPlaces(list, '  ')).toEqual([]);
    expect(searchPlaces(list, 'a', 2).length).toBe(2);
  });

  it('ships a non-empty list for every country of the form', () => {
    for (const iso of Object.values(COUNTRY_ISO)) {
      const list = load(iso);
      expect(list.length, iso).toBeGreaterThan(50);
      expect(list.every((p) => Array.isArray(p) && typeof p[0] === 'string' && p[0].length >= 2)).toBe(true);
    }
    expect(searchPlaces(load('CO'), 'bogota')[0].name).toBe('Bogotá D.C.');
  });
});
