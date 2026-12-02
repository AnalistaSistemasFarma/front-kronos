import { describe, expect, it } from 'vitest';
import { groupByExpiration, monthGrid, shiftMonth } from '../expiryCalendar';

describe('expiry calendar', () => {
  it('month grid is 6 weeks of 7 days, Monday first', () => {
    const g = monthGrid(2026, 11); // 1 Nov 2026 is a Sunday
    expect(g).toHaveLength(6);
    expect(g.every((w) => w.length === 7)).toBe(true);
    expect(g[0][0]).toEqual({ iso: '2026-10-26', day: 26, inMonth: false });
    expect(g[0][6]).toEqual({ iso: '2026-11-01', day: 1, inMonth: true });
    expect(g.flat().filter((d) => d.inMonth)).toHaveLength(30);
  });

  it('groups by expiration date and skips items without date', () => {
    const map = groupByExpiration([
      { id: 1, expirationDate: '2027-01-27' },
      { id: 2, expirationDate: '2027-01-27' },
      { id: 3, expirationDate: '' },
    ]);
    expect(map.get('2027-01-27')?.map((i) => i.id)).toEqual([1, 2]);
    expect(map.size).toBe(1);
  });

  it('shifts months across years', () => {
    expect(shiftMonth(2026, 12, 1)).toEqual({ year: 2027, month: 1 });
    expect(shiftMonth(2026, 1, -1)).toEqual({ year: 2025, month: 12 });
  });
});
