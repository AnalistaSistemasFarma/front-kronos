import { describe, expect, it } from 'vitest';
import { KPIS_KEY, kpisCollapsed, readKpisPref, writeKpisPref } from '../portfolio-prefs';

/* KPI cards shown / collapsed, remembered in the browser (2026-12-11). */
function memoryStorage() {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), m };
}
const throwing = {
  getItem: () => {
    throw new Error('SecurityError');
  },
  setItem: () => {
    throw new Error('QuotaExceededError');
  },
};

describe('KPI cards preference', () => {
  it('defaults: shown on a desktop, collapsed on a phone', () => {
    expect(kpisCollapsed(null, true)).toBe(false);
    expect(kpisCollapsed(null, false)).toBe(true);
  });

  it('the stored choice wins on both', () => {
    expect(kpisCollapsed('collapsed', true)).toBe(true);
    expect(kpisCollapsed('shown', false)).toBe(false);
  });

  it('persists and reads back the choice', () => {
    const s = memoryStorage();
    expect(readKpisPref(s)).toBeNull();
    expect(writeKpisPref('collapsed', s)).toBe(true);
    expect(s.m.get(KPIS_KEY)).toBe('collapsed');
    expect(readKpisPref(s)).toBe('collapsed');
    writeKpisPref('shown', s);
    expect(readKpisPref(s)).toBe('shown');
  });

  it('ignores unknown values and survives blocked or missing storage', () => {
    const s = memoryStorage();
    s.setItem(KPIS_KEY, 'maybe');
    expect(readKpisPref(s)).toBeNull();
    expect(readKpisPref(throwing)).toBeNull();
    expect(writeKpisPref('shown', throwing)).toBe(false);
    expect(readKpisPref(null)).toBeNull();
    expect(writeKpisPref('shown', null)).toBe(false);
  });
});
