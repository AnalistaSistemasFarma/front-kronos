import { describe, expect, it } from 'vitest';
import { compareWeeks, isoWeek, weekLabel, weekSortKey } from '../week';

describe('ISO week dimension', () => {
  it('labels the week by ISO number and its Monday', () => {
    expect(weekLabel('2026-12-01')).toBe('Sem 49 · 30 nov');
    expect(weekLabel('2026-11-30')).toBe('Sem 49 · 30 nov');
    expect(weekLabel('2026-12-06')).toBe('Sem 49 · 30 nov'); // Sunday closes the week
    expect(weekLabel('2026-12-07')).toBe('Sem 50 · 7 dic');
    expect(weekLabel('2025-12-01')).toBe('Sem 49 · 1 dic');
    // Year boundary: 2027-01-01 (Friday) is ISO week 53 of 2026.
    expect(weekLabel('2027-01-01')).toBe('Sem 53 · 28 dic');
    expect(weekLabel('2027-01-04')).toBe('Sem 1 · 4 ene');
    expect(isoWeek('2026-12-10')).toEqual({ week: 50, monday: '2026-12-07', label: 'Sem 50 · 7 dic' });
    expect(weekLabel(null)).toBeNull();
    expect(weekLabel('2026-13-45')).toBeNull();
  });

  it('sorts labels chronologically across years', () => {
    const now = new Date('2026-12-10T12:00:00Z');
    expect(weekSortKey('Sem 49 · 30 nov', now)).toBe('2026-11-30');
    expect(weekSortKey('Sem 49 · 1 dic', now)).toBe('2025-12-01');
    expect(weekSortKey('Sem 1 · 4 ene', now)).toBe('2027-01-04');
    expect(weekSortKey('Sin fecha', now)).toBe('~Sin fecha');
    const labels = ['Sem 2 · 5 ene', 'Sem 50 · 7 dic', 'Sem 49 · 1 dic', 'Sem 49 · 30 nov', 'Sem 10 · 2 mar'];
    expect([...labels].sort(compareWeeks)).toEqual(['Sem 49 · 1 dic', 'Sem 2 · 5 ene', 'Sem 10 · 2 mar', 'Sem 49 · 30 nov', 'Sem 50 · 7 dic']);
  });
});
