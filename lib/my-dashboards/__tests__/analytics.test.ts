import { describe, expect, it } from 'vitest';
import { checkAnalyticsParams, comboError, concentration, insights, multiMeasure, pluralLabel } from '../analytics';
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

describe('insights (fixed templates, no AI)', () => {
  const m: SourceModel = {
    ...model,
    dimensions: [...model.dimensions, { key: 'company', label: 'Empresa', filterable: true, groupable: true, kind: 'text' }],
  };
  const rows: FactRow[] = [
    { company: 'Farma', supplier: 'A', amount: 70, lead: 1, rate: 100 },
    { company: 'Farma', supplier: 'B', amount: 10, lead: 3, rate: 0 },
    { company: 'Ryan', supplier: 'C', amount: 15, lead: 2, rate: 0 },
    { company: 'GSS', supplier: 'D', amount: 5, lead: null, rate: 100 },
  ];
  const text = (l: Array<{ text: string }>) => l.map((x) => x.text).join('');
  it('writes the four templates from the data', () => {
    const out = insights(m, rows, { filters: [], dateRange: null }, { measure: 'amount', i1: 'share:company', i2: 'below:rate:company:50', i3: 'top:supplier:2', i4: 'range:lead:median:company' });
    expect(out.map(text)).toEqual([
      'Empresa con mayor gasto: Farma, con el 80,0 % del total.',
      '1 de 3 empresas tienen trazabilidad por debajo de 50,0 %.',
      'Los 2 primeros proveedores concentran el 85,0 % de gasto.',
      'Lead time (mediana) va de 2 a 2 según empresa.',
    ]);
    expect(out[0].find((x) => x.strong)?.text).toBe('Farma');
  });
  it('validates the templates against the model', () => {
    expect(checkAnalyticsParams(m, { i1: 'share:company' }, 'insights')).toBeNull();
    expect(checkAnalyticsParams(m, {}, 'insights')).toMatch(/at least one/);
    expect(checkAnalyticsParams(m, { i1: 'share:nope' }, 'insights')).toMatch(/dimension/);
    expect(checkAnalyticsParams(m, { i1: 'range:lead:sum:company' }, 'insights')).toMatch(/aggregation/);
    expect(checkAnalyticsParams(m, { i1: 'below:rate:company' }, 'insights')).toMatch(/invalid/);
    expect(checkAnalyticsParams(m, { i1: 'share:company' }, 'chart')).toMatch(/SourceInsights/);
    expect(pluralLabel('Proveedor')).toBe('proveedores');
    expect(pluralLabel('Grupo de artículos')).toBe('grupos de artículos');
  });
});

describe('Section headings', () => {
  it('parse as headings and tag the blocks that follow', async () => {
    const { parsePageDefinition } = await import('../definition');
    const { sectionsOf } = await import('../interactive');
    const { buildDeckModel } = await import('../export-pptx');
    const spec = [
      'root = Stack([a, b])',
      'a = Stack([h1, k1, c1])',
      'b = Stack([h2, k2])',
      'h1 = Section("Resumen ejecutivo", "Periodo")',
      'h2 = Section("Concentración")',
      'k1 = SourceStat("my_requests", {}, "K1")',
      'c1 = SourceChart("my_requests", {view: "by_month"}, "bar", "C1")',
      'k2 = SourceStat("my_requests", {}, "K2")',
    ].join('\n');
    const parsed = parsePageDefinition(spec);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(sectionsOf(parsed.root)).toEqual(['Resumen ejecutivo', 'Resumen ejecutivo', 'Concentración']);
    const blocks = [
      { id: 0, view: 'stat', source: 's', section: 'Resumen ejecutivo', applied: [], ignored: [], truncated: false, leaf: { kind: 'stat', label: 'K1', value: '1' } },
      { id: 1, view: 'chart', source: 's', section: 'Resumen ejecutivo', title: 'C1', applied: [], ignored: [], truncated: false, leaf: { kind: 'chart', chartType: 'bar', labels: ['a'], series: [{ name: 'x', values: [1] }] } },
      { id: 2, view: 'stat', source: 's', section: 'Concentración', applied: [], ignored: [], truncated: false, leaf: { kind: 'stat', label: 'K2', value: '2' } },
    ] as never;
    const deck = buildDeckModel('T', { blocks }, { viewerEmail: 'x', filtersText: '', generatedAt: new Date('2026-12-10T12:00:00Z'), themeLabel: 'GSS' });
    expect(deck.slides.map((s) => `${s.kind}:${s.title}`)).toEqual(['title:T', 'kpis:Resumen ejecutivo', 'chart:Resumen ejecutivo · C1', 'kpis:Concentración', 'notes:Notas']);
  });
});

describe('PowerPoint of a combo (Pareto)', () => {
  it('keeps the combo as a native bar + line chart with a % right axis, and does not repeat the section in the title', async () => {
    const { buildDeckModel } = await import('../export-pptx');
    const blocks = [
      { id: 0, view: 'chart', source: 's', section: 'Pareto', title: 'Pareto', applied: [], ignored: [], truncated: false, leaf: { kind: 'chart', chartType: 'combo', labels: ['A', 'B'], series: [{ name: '% de Gasto', values: [60, 40] }, { name: '% acumulado', values: [60, 100] }], format: { decimals: 1, unit: '%', rightUnit: '%' } } },
    ] as never;
    const deck = buildDeckModel('T', { blocks }, { viewerEmail: 'x', filtersText: '', generatedAt: new Date('2026-12-10T12:00:00Z'), themeLabel: 'GSS' });
    expect(deck.slides[1]).toMatchObject({ kind: 'chart', chart: 'combo', title: 'Pareto', rightFormat: '0"%"' });
  });
});
