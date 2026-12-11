import { createElement, type ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MantineProvider } from '@mantine/core';
import { describe, expect, it, vi } from 'vitest';
// The CSS module is not processed in Node: each class is worth its own name.
vi.mock('../portfolio/portfolio.module.css', () => ({ default: new Proxy({}, { get: (_t, k) => String(k) }) }));
vi.mock('../../chat/AgentAvatar', () => ({ default: () => null }));
import { activeKpi, filterForKpi, filterForScope, kpiSummary, OPEN_PROJECT_STATUSES, PortfolioKpiSection, scopeOf } from '../portfolio/PortfolioPanel';
import { EMPTY_PORTFOLIO_FILTER, matchesPortfolioFilter, type PortfolioItem } from '../../../lib/proyectos/schedule-rules';

/*
 * Portfolio panel (2026-12-11): the Abiertos / Finalizados / Todos scope, the "Finalizados" KPI and
 * the collapsible KPI block.
 */
const render = (el: ReactElement) => renderToStaticMarkup(createElement(MantineProvider, null, el));
const kpis = { inProgress: 35, delayed: 16, atRisk: 13, finished: 18, finishedThisMonth: 0 };

const item = (o: Partial<PortfolioItem>): PortfolioItem => ({
  status: 'in_progress',
  health: 'on_track',
  startDate: '2026-01-01',
  plannedEndDate: '2026-12-31',
  actualEndDate: null,
  companyId: 1,
  responsibleIds: [],
  ...o,
});

describe('status scope', () => {
  const open = item({});
  const onHold = item({ status: 'on_hold', health: 'at_risk' });
  const finished = item({ status: 'finished', health: 'closed', actualEndDate: '2026-03-10' });
  const cancelled = item({ status: 'cancelled', health: 'closed' });
  const all = [open, onHold, finished, cancelled];
  const keep = (f: typeof EMPTY_PORTFOLIO_FILTER) => all.filter((i) => matchesPortfolioFilter(i, f));

  it('Abiertos keeps the open statuses, Finalizados the finished ones, Todos everything', () => {
    expect(OPEN_PROJECT_STATUSES).toEqual(['planned', 'in_progress', 'on_hold']);
    expect(keep(filterForScope(EMPTY_PORTFOLIO_FILTER, 'open'))).toEqual([open, onHold]);
    expect(keep(filterForScope(EMPTY_PORTFOLIO_FILTER, 'finished'))).toEqual([finished]);
    expect(keep(filterForScope(EMPTY_PORTFOLIO_FILTER, 'all'))).toEqual(all);
  });

  it('keeps company, responsible and dates; clears the health quick filter', () => {
    const f = { ...EMPTY_PORTFOLIO_FILTER, companyId: 7, responsibleIds: ['u1'], from: '2026-01-01', healths: ['delayed' as const] };
    const g = filterForScope(f, 'finished');
    expect(g).toMatchObject({ companyId: 7, responsibleIds: ['u1'], from: '2026-01-01', statuses: ['finished'], healths: [] });
  });

  it('reads the scope back from the filter (default Todos), or none for a custom status choice', () => {
    expect(scopeOf(EMPTY_PORTFOLIO_FILTER)).toBe('all');
    expect(scopeOf(filterForScope(EMPTY_PORTFOLIO_FILTER, 'open'))).toBe('open');
    expect(scopeOf({ ...EMPTY_PORTFOLIO_FILTER, statuses: ['on_hold', 'planned', 'in_progress'] })).toBe('open');
    expect(scopeOf(filterForScope(EMPTY_PORTFOLIO_FILTER, 'finished'))).toBe('finished');
    expect(scopeOf({ ...EMPTY_PORTFOLIO_FILTER, statuses: ['on_hold'] })).toBeNull();
  });
});

describe('Finalizados KPI', () => {
  it('filters every finished project (no month range) and is the same as the Finalizados chip', () => {
    const f = filterForKpi('finished');
    expect(f).toEqual({ ...EMPTY_PORTFOLIO_FILTER, statuses: ['finished'] });
    expect(activeKpi(filterForScope(EMPTY_PORTFOLIO_FILTER, 'finished'))).toBe('finished');
    expect(activeKpi(EMPTY_PORTFOLIO_FILTER)).toBeNull();
  });
});

describe('collapsible KPI block', () => {
  it('summary line for the collapsed state', () => {
    expect(kpiSummary(kpis)).toBe('35 en curso · 16 atrasados · 13 en riesgo · 18 finalizados');
    expect(kpiSummary({ inProgress: 1, delayed: 1, atRisk: 0, finished: 1, finishedThisMonth: 1 })).toBe('1 en curso · 1 atrasado · 0 en riesgo · 1 finalizado');
  });

  it('open: "Indicadores" toggle and the four cards, Finalizados with this month below', () => {
    const html = render(createElement(PortfolioKpiSection, { kpis, active: null, onToggle: () => {}, collapsed: false, onCollapsedChange: () => {} }));
    expect(html).toContain('aria-expanded="true"');
    expect(html).toContain('Indicadores');
    expect(html).toContain('data-testid="portafolio-kpi-finished"');
    expect(html).toContain('Finalizados');
    expect(html).toContain('0 este mes');
    expect(html).not.toContain('Finalizados este mes');
  });

  it('collapsed: the one-line summary is the (tappable) toggle', () => {
    const html = render(createElement(PortfolioKpiSection, { kpis, active: null, onToggle: () => {}, collapsed: true, onCollapsedChange: () => {} }));
    expect(html).toContain('aria-expanded="false"');
    expect(html).toContain('35 en curso · 16 atrasados · 13 en riesgo · 18 finalizados');
  });
});
