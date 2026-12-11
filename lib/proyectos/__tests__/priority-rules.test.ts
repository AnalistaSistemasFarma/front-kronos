import { describe, expect, it } from 'vitest';
import {
  comparePortfolio,
  healthRank,
  isPortfolioSort,
  matchesPriorityFilter,
  normalizeProjectPriority,
  priorityFromDb,
  priorityLabel,
  priorityRank,
  type SortableProject,
} from '../priority-rules';
import { EMPTY_PORTFOLIO_FILTER, matchesPortfolioFilter, type PortfolioItem } from '../schedule-rules';

/* Project priority (2026-12-11): values, validation, filter and the portfolio comparator. */

const item = (o: Partial<SortableProject> & { idProject: number }): SortableProject => ({
  name: `P${o.idProject}`,
  priority: null,
  health: 'on_track',
  plannedEndDate: '2026-12-31',
  progress: 50,
  ...o,
});
const order = (list: SortableProject[], sort?: Parameters<typeof comparePortfolio>[2]) => [...list].sort((a, b) => comparePortfolio(a, b, sort)).map((x) => x.idProject);

describe('priority values and validation', () => {
  it('reads the database value; NULL and unknown are "Sin prioridad"', () => {
    expect(priorityFromDb('critical')).toBe('critical');
    expect(priorityFromDb(null)).toBeNull();
    expect(priorityFromDb('urgent')).toBeNull();
    expect(priorityLabel('high')).toBe('Alta');
    expect(priorityLabel(null)).toBe('Sin prioridad');
  });

  it('accepts the four values and null / empty / none to clear it', () => {
    for (const v of ['critical', 'high', 'medium', 'low']) expect(normalizeProjectPriority(v)).toEqual({ ok: true, value: v });
    for (const v of [null, '', 'none']) expect(normalizeProjectPriority(v)).toEqual({ ok: true, value: null });
  });

  it('rejects anything else with a Spanish message', () => {
    for (const v of ['urgent', 'Critical', 'HIGH', 1, true, {}, [], undefined]) {
      const r = normalizeProjectPriority(v);
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.error).toMatch(/prioridad/);
    }
  });

  it('ranks Crítica, Alta, Media, Baja, Sin prioridad and Atrasado, En riesgo, Al día', () => {
    expect([priorityRank('critical'), priorityRank('high'), priorityRank('medium'), priorityRank('low'), priorityRank(null)]).toEqual([0, 1, 2, 3, 4]);
    expect(healthRank('delayed')).toBeLessThan(healthRank('at_risk'));
    expect(healthRank('at_risk')).toBeLessThan(healthRank('on_track'));
    expect(healthRank('on_track')).toBeLessThan(healthRank('closed'));
  });

  it('sort values', () => {
    for (const v of ['priority', 'end', 'name', 'progress']) expect(isPortfolioSort(v)).toBe(true);
    for (const v of ['', 'health', null, 3]) expect(isPortfolioSort(v)).toBe(false);
  });
});

describe('priority filter', () => {
  it('empty = any; "none" keeps the projects without priority', () => {
    expect(matchesPriorityFilter(null, [])).toBe(true);
    expect(matchesPriorityFilter('low', undefined)).toBe(true);
    expect(matchesPriorityFilter(null, ['none'])).toBe(true);
    expect(matchesPriorityFilter('high', ['none'])).toBe(false);
    expect(matchesPriorityFilter('high', ['critical', 'high'])).toBe(true);
  });

  it('is part of the portfolio filter', () => {
    const base: PortfolioItem = { status: 'in_progress', health: 'on_track', startDate: '2026-11-01', plannedEndDate: '2026-12-31', actualEndDate: null, companyId: 1, responsibleIds: [], priority: 'medium' };
    expect(matchesPortfolioFilter(base, { ...EMPTY_PORTFOLIO_FILTER, priorities: ['medium'] })).toBe(true);
    expect(matchesPortfolioFilter(base, { ...EMPTY_PORTFOLIO_FILTER, priorities: ['critical', 'none'] })).toBe(false);
    expect(matchesPortfolioFilter({ ...base, priority: undefined }, { ...EMPTY_PORTFOLIO_FILTER, priorities: ['none'] })).toBe(true);
  });
});

describe('portfolio comparator', () => {
  it('priority first: Crítica, Alta, Media, Baja, Sin prioridad', () => {
    const list = [
      item({ idProject: 1, priority: null }),
      item({ idProject: 2, priority: 'low' }),
      item({ idProject: 3, priority: 'critical' }),
      item({ idProject: 4, priority: 'medium' }),
      item({ idProject: 5, priority: 'high' }),
    ];
    expect(order(list)).toEqual([3, 5, 4, 2, 1]);
    expect(order(list, 'priority')).toEqual([3, 5, 4, 2, 1]);
  });

  it('same priority: Atrasado, En riesgo, Al día, then closed', () => {
    const list = [
      item({ idProject: 1, priority: 'high', health: 'on_track' }),
      item({ idProject: 2, priority: 'high', health: 'closed' }),
      item({ idProject: 3, priority: 'high', health: 'delayed' }),
      item({ idProject: 4, priority: 'high', health: 'at_risk' }),
    ];
    expect(order(list)).toEqual([3, 4, 1, 2]);
  });

  it('same priority and health: earlier planned end, then name, then id', () => {
    const list = [
      item({ idProject: 1, name: 'Beta', plannedEndDate: '2027-02-01' }),
      item({ idProject: 2, name: 'Zeta', plannedEndDate: '2027-01-01' }),
      item({ idProject: 3, name: 'Álvaro', plannedEndDate: '2027-02-01' }),
      item({ idProject: 4, name: 'Beta', plannedEndDate: '2027-02-01' }),
      item({ idProject: 5, name: 'Sin fecha', plannedEndDate: null }),
    ];
    expect(order(list)).toEqual([2, 3, 1, 4, 5]);
  });

  it('a lower priority never jumps ahead because of its health', () => {
    const list = [item({ idProject: 1, priority: 'low', health: 'delayed' }), item({ idProject: 2, priority: 'medium', health: 'on_track' })];
    expect(order(list)).toEqual([2, 1]);
  });

  it('Fecha de fin: planned end, then priority, then name; without a date last', () => {
    const list = [
      item({ idProject: 1, plannedEndDate: '2027-03-01', priority: 'critical' }),
      item({ idProject: 2, plannedEndDate: '2027-01-01', priority: null }),
      item({ idProject: 3, plannedEndDate: '2027-01-01', priority: 'high' }),
      item({ idProject: 4, plannedEndDate: null, priority: 'critical' }),
    ];
    expect(order(list, 'end')).toEqual([3, 2, 1, 4]);
  });

  it('Nombre: Spanish A-Z ignoring accents and case', () => {
    const list = [item({ idProject: 1, name: 'zeta' }), item({ idProject: 2, name: 'Árbol' }), item({ idProject: 3, name: 'beta' })];
    expect(order(list, 'name')).toEqual([2, 3, 1]);
  });

  it('Avance: less progress first, then priority; without a schedule last', () => {
    const list = [
      item({ idProject: 1, progress: 80 }),
      item({ idProject: 2, progress: 10, priority: 'low' }),
      item({ idProject: 3, progress: 10, priority: 'critical' }),
      item({ idProject: 4, progress: null }),
    ];
    expect(order(list, 'progress')).toEqual([3, 2, 1, 4]);
  });

  it('is a stable total order (antisymmetric) on a mixed grid', () => {
    const priorities = ['critical', 'high', 'medium', 'low', null] as const;
    const healths = ['delayed', 'at_risk', 'on_track', 'closed'] as const;
    const list: SortableProject[] = [];
    let id = 1;
    for (const p of priorities) for (const h of healths) list.push(item({ idProject: id++, priority: p, health: h, plannedEndDate: `2027-0${(id % 9) + 1}-01` }));
    for (const sort of ['priority', 'end', 'name', 'progress'] as const)
      for (const a of list) for (const b of list) expect(Math.sign(comparePortfolio(a, b, sort)) + Math.sign(comparePortfolio(b, a, sort))).toBe(0);
  });
});
