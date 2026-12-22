import { describe, expect, it } from 'vitest';
import { daysUntil, splitRenewals } from '../renewals';

describe('renewals', () => {
  it('counts days across a year change', () => {
    expect(daysUntil('2027-01-02', '2026-12-30')).toBe(3);
    expect(daysUntil('', '2026-12-30')).toBeNull();
    expect(daysUntil('bad', '2026-12-30')).toBeNull();
  });

  it('separates today from the next 7 days, soonest first', () => {
    const items = [
      { id: 1, expirationDate: '2026-12-29' },
      { id: 2, expirationDate: '2026-12-22' },
      { id: 3, expirationDate: '2026-12-23' },
      { id: 4, expirationDate: '2026-12-30' },
      { id: 5, expirationDate: '2026-12-21' },
      { id: 6, expirationDate: '' },
    ];
    const r = splitRenewals(items, '2026-12-22');
    expect(r.today.map((i) => i.id)).toEqual([2]);
    expect(r.upcoming.map((i) => [i.id, i.daysLeft])).toEqual([
      [3, 1],
      [1, 7],
    ]);
  });
});
