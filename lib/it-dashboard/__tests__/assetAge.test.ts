import { describe, expect, it } from 'vitest';
import { ageBand, assetAgeYears, summarizeByAge } from '../assetAge';

const today = '2026-12-23';

describe('asset age', () => {
  it('counts completed years', () => {
    expect(assetAgeYears('2016-12-23T00:00:00.000Z', today)).toBe(10);
    expect(assetAgeYears('2016-12-24T00:00:00.000Z', today)).toBe(9);
    expect(assetAgeYears('2027-01-10', today)).toBe(0);
    expect(assetAgeYears(null, today)).toBeNull();
    expect(assetAgeYears('1900-01-01', today)).toBeNull();
  });

  it('red from 10 years, yellow from 5 to 9, green under 5', () => {
    expect(ageBand('2016-12-23', today)).toBe('red');
    expect(ageBand('2016-12-24', today)).toBe('yellow');
    expect(ageBand('2021-12-23', today)).toBe('yellow');
    expect(ageBand('2021-12-24', today)).toBe('green');
    expect(ageBand('', today)).toBe('unknown');
  });

  it('gives the total and the holders of each band', () => {
    const summary = summarizeByAge(
      [
        { purchaseDate: '2010-01-01', user: null },
        { purchaseDate: '2010-01-01', user: ' ' },
        { purchaseDate: '2010-01-01', user: 'Ana  Ruiz' },
        { purchaseDate: '2025-01-01', user: 'Luis' },
      ],
      today
    );
    expect(summary.map((s) => [s.band, s.total])).toEqual([['red', 3], ['yellow', 0], ['green', 1], ['unknown', 0]]);
    expect(summary[0].users).toEqual([
      { name: 'Ana Ruiz', total: 1 },
      { name: 'Sin asignar', total: 2 },
    ]);
  });
});
