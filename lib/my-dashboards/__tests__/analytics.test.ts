import { describe, expect, it } from 'vitest';
import { checkAnalyticsParams, comboError, concentration, multiMeasure } from '../analytics';
import { aggregate, median, pivot, type FactRow, type SourceModel } from '../model';

const model: SourceModel = {
  dimensions: [
    { key: 'supplier', label: 'Proveedor', filterable: true, groupable: true, kind: 'text' },
    { key: 'month', label: 'Mes', filterable: true, groupable: true, kind: 'month' },
  ],
  measures: [
    { key: 'amount', label: 'Gasto', aggregations: ['sum', 'avg'], defaultAggregation: 'sum', format: 'money' },
    { key: 'lead', label: 'Lead time', aggregations: ['avg', 'median', 'min', 'max'], defaultAggregation: 'avg', format: 'number' },
    { key: 'rate', label: 'Trazabilidad', aggregations: ['avg'], defaultAggregation: 'avg', format: 'percent' },
  ],
  hierarchies: [],
  dateDimension: null,
  maxMonths: 12,
  maxLineMonths: 6,
  maxFacts: 1000,
};

const facts: FactRow[] = [
  { supplier: 'A', month: '2026-01', amount: 60, lead: 1, rate: 100 },
  { supplier: 'A', month: '2026-02', amount: 20, lead: 9, rate: 0 },
  { supplier: 'B', month: '2026-01', amount: 15, lead: 2, rate: 100 },
  { supplier: 'C', month: '2026-02', amount: 5, lead: 3, rate: null },
];
const base = { groupBy: ['supplier'], filters: [], dateRange: null, limit: 10 };

describe('median aggregation', () => {
  it('computes the median of the group (and of the total)', () => {
    expect(median([3, 1, 2])).toBe(2);
    expect(median([4, 1, 3, 2])).toBe(2.5);
    expect(median([])).toBe(0);
    const r = aggregate(model, facts, { ...base, measures: [{ key: 'lead', agg: 'median' }] });
    expect(r.rows.find((x) => x.keys[0] === 'A')!.values[0]).toBe(5);
    expect(r.totals[0]).toBe(2.5);
    const p = pivot(model, facts, { rows: 'supplier', columns: null, values: 'lead', agg: 'median' }, [], null, 10);
    expect(p.grandTotal).toBe(2.5);
  });
  it('a 0/100 flag averaged is a rate (nulls ignored)', () => {
    const r = aggregate(model, facts, { ...base, groupBy: [], measures: [{ key: 'rate', agg: 'avg' }], limit: 1 });
    expect(r.totals[0]).toBeCloseTo(66.67, 1);
  });
});

describe('measures (several series, Pareto)', () => {
  it('shares and cumulative share use the total of ALL groups', () => {
    const r = multiMeasure(model, facts, { ...base, limit: 2 }, 'amount:pct,cumulative_pct');
    expect(r.keys).toEqual(['A', 'B']);
    expect(r.series[0].values).toEqual([80, 15]);
    expect(r.series[1].values).toEqual([80, 95]);
    expect(r.series[1].format).toBe('percent');
    expect(r.hiddenRows).toBe(1);
  });
  it('mixes aggregations of the same measure', () => {
    const r = multiMeasure(model, facts, base, 'lead:avg,lead:median');
    expect(r.series.map((s) => s.name)).toEqual(['Lead time', 'Lead time (mediana)']);
  });
  it('validates the tokens against the model', () => {
    expect(checkAnalyticsParams(model, { groupBy: 'supplier', measures: 'amount:pct,cumulative_pct' }, 'chart')).toBeNull();
    expect(checkAnalyticsParams(model, { groupBy: 'supplier', measures: 'nope' }, 'chart')).toMatch(/unknown/);
    expect(checkAnalyticsParams(model, { groupBy: 'supplier', measures: 'lead:sum' }, 'chart')).toMatch(/aggregation/);
    expect(checkAnalyticsParams(model, { groupBy: 'supplier', measures: 'lead,cumulative_pct' }, 'chart')).toMatch(/cumulative/);
    expect(checkAnalyticsParams(model, { measures: 'amount' }, 'chart')).toMatch(/groupBy/);
    expect(checkAnalyticsParams(model, { groupBy: 'supplier', measures: 'amount,cumulative_pct' }, 'table')).toMatch(/SourceChart/);
    expect(checkAnalyticsParams(model, { groupBy: 'supplier', measures: 'amount' }, 'stat')).toMatch(/SourceChart/);
    expect(comboError({ measures: 'amount' })).toMatch(/two series/);
    expect(comboError({ measures: 'amount,cumulative_pct' })).toBeNull();
  });
});

describe('top (concentration)', () => {
  it('share of the N largest groups', () => {
    const r = concentration(model, facts, { filters: [], dateRange: null }, 'supplier', { key: 'amount', agg: 'sum' }, [1, 2, 50]);
    expect(r.labels).toEqual(['Top 1', 'Top 2', 'Top 50']);
    expect(r.values).toEqual([80, 95, 100]);
    expect(r.groups).toBe(3);
  });
  it('rules', () => {
    expect(checkAnalyticsParams(model, { groupBy: 'supplier', top: '5,10' }, 'chart')).toBeNull();
    expect(checkAnalyticsParams(model, { groupBy: 'supplier', top: '5,10' }, 'stat')).toMatch(/one top/);
    expect(checkAnalyticsParams(model, { top: 5 }, 'stat')).toMatch(/groupBy/);
    expect(checkAnalyticsParams(model, { groupBy: 'supplier', top: 5, measure: 'lead' }, 'stat')).toMatch(/sum or count/);
  });
});
