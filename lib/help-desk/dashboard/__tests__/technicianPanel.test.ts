import { describe, expect, it } from 'vitest';
import type { HelpdeskCaseDetail } from '../aggregate';
import {
  countPanelFilters,
  EMPTY_PANEL_FILTERS,
  filterPanelCases,
  groupPanelCases,
  rangeFromYearMonth,
  summarizeStatus,
  toggleGroupValue,
  type TechnicianPanelFilters,
} from '../technicianPanel';

function c(overrides: Partial<HelpdeskCaseDetail>): HelpdeskCaseDetail {
  return {
    id: 1,
    subject: 'Caso',
    status: 'Resuelto',
    statusGroup: 'resolved',
    caseType: 'Solicitud',
    company: 'GSS',
    department: 'GERENCIA',
    technician: 'Rafael Solarte',
    category: 'Hardware',
    subcategory: 'Portátil',
    activity: 'Revisión',
    createdAt: '2026-01-10',
    endDate: '2026-01-12',
    resolutionDays: 2,
    ...overrides,
  };
}

const cases = [
  c({ id: 1 }),
  c({ id: 2, status: 'Abierto', statusGroup: 'open', endDate: null, resolutionDays: null, department: 'PRODUCCIÓN', createdAt: '2026-02-03' }),
  c({ id: 3, status: 'Cancelado', statusGroup: 'cancelled', endDate: null, resolutionDays: null, category: 'Software', subcategory: 'Correo', activity: 'Clave', createdAt: '2025-11-20' }),
  c({ id: 4, resolutionDays: 4, subcategory: 'Impresora', activity: 'Atasco', createdAt: '2026-01-25' }),
];

const f = (o: Partial<TechnicianPanelFilters>): TechnicianPanelFilters => ({ ...EMPTY_PANEL_FILTERS, ...o });
const ids = (o: Partial<TechnicianPanelFilters>) => filterPanelCases(cases, f(o)).map((x) => x.id);

describe('technician panel', () => {
  it('date range from the dashboard year / month', () => {
    expect(rangeFromYearMonth(null, null)).toEqual({ from: '', to: '' });
    expect(rangeFromYearMonth(2026, null)).toEqual({ from: '2026-01-01', to: '2026-12-31' });
    expect(rangeFromYearMonth(2026, 2)).toEqual({ from: '2026-02-01', to: '2026-02-28' });
    expect(rangeFromYearMonth(2024, 2)).toEqual({ from: '2024-02-01', to: '2024-02-29' });
  });

  it('filters by status, dates, area, category, subcategory, activity and text', () => {
    expect(ids({})).toEqual([1, 2, 3, 4]);
    expect(ids({ status: 'open' })).toEqual([2]);
    expect(ids({ status: 'cancelled' })).toEqual([3]);
    expect(ids({ from: '2026-01-01', to: '2026-01-31' })).toEqual([1, 4]);
    expect(ids({ department: ['PRODUCCIÓN'] })).toEqual([2]);
    expect(ids({ category: ['Hardware'], activity: ['Atasco'] })).toEqual([4]);
    expect(ids({ search: 'produccion' })).toEqual([2]);
  });

  it('status summary ignores the status filter itself and averages resolution days', () => {
    const s = summarizeStatus(cases, f({ status: 'open', category: ['Hardware'] }));
    expect(s).toEqual({ all: 3, open: 1, resolved: 2, cancelled: 0, avgResolutionDays: 3 });
  });

  it('groups by a dimension keeping all its values, with status split', () => {
    const g = groupPanelCases(cases, f({ category: ['Hardware'] }), 'category');
    expect(g.map((x) => [x.name, x.total])).toEqual([
      ['Hardware', 3],
      ['Software', 1],
    ]);
    expect(g[0]).toMatchObject({ open: 1, resolved: 2, cancelled: 0, percent: 75 });
    const sub = groupPanelCases(cases, f({ category: ['Hardware'] }), 'subcategory');
    expect(sub.map((x) => x.name)).toEqual(['Portátil', 'Impresora']);
  });

  it('a group click selects and a second click clears; counts active filters', () => {
    const one = toggleGroupValue(EMPTY_PANEL_FILTERS, 'department', 'GERENCIA');
    expect(one.department).toEqual(['GERENCIA']);
    expect(toggleGroupValue(one, 'department', 'GERENCIA').department).toEqual([]);
    expect(toggleGroupValue(one, 'department', 'PRODUCCIÓN').department).toEqual(['PRODUCCIÓN']);
    expect(countPanelFilters(f({ status: 'open', from: '2026-01-01', category: ['Hardware'] }))).toBe(3);
    expect(countPanelFilters(EMPTY_PANEL_FILTERS)).toBe(0);
  });
});
