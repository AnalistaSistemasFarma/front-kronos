import { describe, expect, it } from 'vitest';
import { electionBrand, motifTile, rosettePath, type BrandMotif } from '../brand';

describe('electionBrand', () => {
  it('uses the official OLP colors and logo', () => {
    const b = electionBrand('ONELATAMPHARMA');
    expect(b.key).toBe('olp');
    expect(b.primary).toBe('#005ea8');
    expect(b.logo).toBe('/brands/olp/olp-logo.png');
    expect(b.motif).toBe('hexagon');
  });

  it('matches ONE LATAM ONCO before the generic OneLatam rule', () => {
    expect(electionBrand('ONE LATAM ONCO').key).toBe('olp-onco');
  });

  it('recognizes companies with suffixes or trailing spaces', () => {
    expect(electionBrand('FARMALOGICA S.A.').key).toBe('farmalogica');
    expect(electionBrand('LABORATORIOS RYAN ').key).toBe('ryan');
    expect(electionBrand('GSS').key).toBe('gss');
  });

  it('gives an unknown company a stable identity from its name', () => {
    const a = electionBrand('Acme Salud S.A.S.');
    expect(a.key).toBe('generic');
    expect(a.logo).toBeNull();
    expect(a.mark).toBe('AS');
    expect(electionBrand('Acme Salud S.A.S.')).toEqual(a);
  });

  it('handles an empty company', () => {
    expect(electionBrand(null).label).toBe('Empresa');
  });
});

describe('brand drawing helpers', () => {
  it('builds a closed rosette path', () => {
    const d = rosettePath({ R: 70, r: 22, d: 30 }, 96);
    expect(d.startsWith('M')).toBe(true);
    const nums = d.match(/-?\d+\.\d+/g)!.map(Number);
    expect(Math.max(...nums.map(Math.abs))).toBeLessThanOrEqual(96.01);
  });

  it('produces motif tiles without duplicated SVG attributes', () => {
    const motifs: BrandMotif[] = ['network', 'hexagon', 'cross', 'rings', 'grid', 'waves', 'route'];
    for (const m of motifs) {
      const { url } = motifTile(m, '#2a8a5f');
      const svg = decodeURIComponent(url.slice('url("data:image/svg+xml,'.length, -2));
      for (const tag of svg.match(/<[a-z]+[^>]*>/g) ?? []) {
        const names = [...tag.matchAll(/\s([a-z-]+)=/g)].map((x) => x[1]);
        expect(new Set(names).size, `${m}: ${tag}`).toBe(names.length);
      }
      expect(url).not.toContain('#');
    }
  });
});
