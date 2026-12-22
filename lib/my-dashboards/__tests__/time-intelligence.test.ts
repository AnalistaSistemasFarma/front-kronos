import { describe, expect, it, vi } from 'vitest';
import { allowedSourceKeys } from '../access-rules';
import { parsePageDefinition } from '../definition';
import { EMPTY_STATE, resolveInteractive, type InteractiveDeps } from '../interactive';
import { effectiveModel, type DateRangeValue, type FactRow } from '../model';
import { OLP_SALES_MODEL } from '../sources/olp-sales-model';
import { MY_REQUESTS_MODEL } from '../sources/my-requests';
import { checkSourceParams, type SourceRuntime } from '../sources/registry';
import {
  alignedKey,
  monthLabel,
  resolveTimeBlock,
  shiftDate,
  shiftRange,
  variationPct,
  windowMonths,
  type TimeBlockInput,
  type TimeSpec,
} from '../time-intelligence';
import type { AuditEvent } from '../resolve';
import type { AccessRule, CatalogEntry, Viewer } from '../types';

/**
 * Time intelligence of "Mis tableros" (compare / calc): generic for every model source with a
 * date dimension (Nicolás Rivera, 2026-12-10).
 */

describe('dates and alignment', () => {
  it('shifts dates by months, clamping the day (Feb / leap years)', () => {
    expect(shiftDate('2026-12-10', -12)).toBe('2025-12-10');
    expect(shiftDate('2028-02-29', -12)).toBe('2027-02-28');
    expect(shiftDate('2024-03-31', -1)).toBe('2024-02-29');
    expect(shiftDate('2026-03-31', -1)).toBe('2026-02-28');
    expect(shiftDate('2026-01-15', -2)).toBe('2025-11-15');
    expect(shiftRange({ from: '2026-07-01', to: '2026-12-10' }, 6)).toEqual({ from: '2026-01-01', to: '2026-06-10' });
  });

  it('month list, labels, aligned keys and variation', () => {
    expect(windowMonths({ from: '2025-11-01', to: '2026-02-10' })).toEqual(['2025-11', '2025-12', '2026-01', '2026-02']);
    expect(['2026-01', '2026-12'].map(monthLabel)).toEqual(['Ene', 'Dic']);
    const month = OLP_SALES_MODEL.dimensions.find((d) => d.key === 'month');
    const date = OLP_SALES_MODEL.dimensions.find((d) => d.key === 'date');
    const zone = OLP_SALES_MODEL.dimensions.find((d) => d.key === 'zone');
    expect(alignedKey(month, '2026-02', 12)).toBe('2025-02');
    expect(alignedKey(date, '2028-02-29', 12)).toBe('2027-02-28');
    expect(alignedKey(zone, 'Caribe', 12)).toBe('Caribe');
    expect(variationPct(120, 100)).toBe(20);
    expect(variationPct(50, -100)).toBe(150);
    expect(variationPct(10, 0)).toBeNull();
  });
});

const model = effectiveModel(OLP_SALES_MODEL, ['company', 'zone', 'month', 'date', 'net_sales', 'invoices']);
const facts: FactRow[] = [
  // previous year
  { zone: 'Caribe', month: '2025-10', date: '2025-10-05', doc: 'a', net_sales: 100 },
  { zone: 'Andina', month: '2025-12', date: '2025-12-09', doc: 'b', net_sales: 50 },
  { zone: 'Andina', month: '2025-12', date: '2025-12-20', doc: 'c', net_sales: 999 }, // after the same-day cut (Dec 10)
  { zone: 'Caribe', month: '2025-02', date: '2025-02-10', doc: 'x', net_sales: 7 }, // outside the windows
  // current year (no November: missing month)
  { zone: 'Caribe', month: '2026-01', date: '2026-01-10', doc: 'y', net_sales: 11 },
  { zone: 'Caribe', month: '2026-10', date: '2026-10-05', doc: 'd', net_sales: 150 },
  { zone: 'Andina', month: '2026-12', date: '2026-12-02', doc: 'e', net_sales: 40 },
];
const salesMeasure = model.measures.find((m) => m.key === 'net_sales')!;
const range: DateRangeValue = { from: '2026-10-01', to: '2026-12-10' };

function input(time: TimeSpec, over: Partial<TimeBlockInput> = {}): TimeBlockInput & { loads: DateRangeValue[] } {
  const loads: DateRangeValue[] = [];
  return {
    model,
    view: 'chart',
    time,
    measure: salesMeasure,
    agg: 'sum',
    filters: [],
    baseFilters: [],
    range,
    today: new Date('2026-12-10T12:00:00Z'),
    maxWindowMonths: 12,
    maxLookbackMonths: 24,
    groupBy: 'month',
    load: async (r) => {
      loads.push(r);
      return facts;
    },
    loads,
    ...over,
  };
}

describe('resolveTimeBlock', () => {
  it('year over year by month: Ene–Dic labels, missing months as 0, same-day cut', async () => {
    const i = input({ compare: 'previous_year', calc: null });
    const r = await resolveTimeBlock(i);
    if (r.kind !== 'chart') throw new Error('chart');
    expect(r.labels).toEqual(['Oct', 'Nov', 'Dic']);
    expect(r.keys).toEqual(['2026-10', '2026-11', '2026-12']);
    expect(r.series).toEqual([
      { name: '2026', values: [150, 0, 40] },
      { name: '2025', values: [100, 0, 50] },
    ]);
    expect(r.export.rows[0]).toEqual(['2026-10', 150, 100, 50]);
    expect(r.export.rows[1]).toEqual(['2026-11', 0, 0, null]);
    expect(i.loads).toEqual([range, { from: '2025-10-01', to: '2025-12-10' }]);
  });

  it('previous period, variation %, running total, YTD and % of total', async () => {
    const pp = await resolveTimeBlock(input({ compare: 'previous_period', calc: null }));
    if (pp.kind !== 'chart') throw new Error('chart');
    expect(pp.series.map((s) => s.name)).toEqual(['Período actual', 'Período anterior']);
    expect(pp.labels).toEqual(['2026-10', '2026-11', '2026-12']);
    const v = await resolveTimeBlock(input({ compare: 'previous_year', calc: 'variation_pct' }));
    if (v.kind !== 'chart') throw new Error('chart');
    expect(v.series).toEqual([{ name: 'Variación % vs 2025', values: [50, 0, -20] }]);
    expect(v.format).toEqual({ decimals: 1, unit: '%' });
    const run = await resolveTimeBlock(input({ compare: null, calc: 'running_total' }));
    if (run.kind !== 'chart') throw new Error('chart');
    expect(run.series[0].values).toEqual([150, 150, 190]);
    const ytd = await resolveTimeBlock(input({ compare: null, calc: 'ytd' }));
    if (ytd.kind !== 'chart') throw new Error('chart');
    expect(ytd.series[0].values).toEqual([161, 161, 201]); // January (11) counts
    const share = await resolveTimeBlock(input({ compare: null, calc: 'pct_of_total' }, { groupBy: 'zone' }));
    if (share.kind !== 'chart') throw new Error('chart');
    expect(share.keys).toEqual(['Caribe', 'Andina']);
    expect(share.series[0].values).toEqual([78.9, 21.1]);
  });

  it('stat: previous value and variation in the hint; ytd from January', async () => {
    const s = await resolveTimeBlock(input({ compare: 'previous_year', calc: null }, { view: 'stat' }));
    expect(s).toMatchObject({ kind: 'stat', value: 190, trend: 'up', hint: expect.stringContaining('2025: $ 150') });
    const ytd = await resolveTimeBlock(input({ compare: null, calc: 'ytd' }, { view: 'stat' }));
    expect(ytd).toMatchObject({ kind: 'stat', value: 201 });
  });

  it('pivot: compared periods as columns, variation as total; % of total', async () => {
    const pv = await resolveTimeBlock(input({ compare: 'previous_year', calc: null }, { view: 'pivot', pivotConfig: { rows: 'zone', columns: null, values: 'net_sales', agg: 'sum' } }));
    if (pv.kind !== 'pivot') throw new Error('pivot');
    expect(pv.result.columnKeys).toEqual(['2026', '2025']);
    expect(pv.result.rows).toEqual([
      { key: 'Caribe', cells: [150, 100], total: 50 },
      { key: 'Andina', cells: [40, 50], total: -20 },
    ]);
    expect(pv.totalLabel).toBe('Variación %');
    const share = await resolveTimeBlock(input({ compare: null, calc: 'pct_of_total' }, { view: 'pivot', pivotConfig: { rows: 'zone', columns: null, values: 'net_sales', agg: 'sum' } }));
    if (share.kind !== 'pivot') throw new Error('pivot');
    expect(share.result.grandTotal).toBe(100);
  });

  it('keeps the window cap per period and the lookback limit', async () => {
    await expect(resolveTimeBlock(input({ compare: 'previous_year', calc: null }, { maxWindowMonths: 2 }))).rejects.toThrow(/máximo 2 meses/);
    await expect(resolveTimeBlock(input({ compare: 'previous_period', calc: null }, { range: { from: '2025-01-01', to: '2026-12-10' }, maxWindowMonths: 24 }))).rejects.toThrow(/24 meses atrás/);
  });
});

describe('params rules (both sources, app side; the MCP side is in mcp-parity)', () => {
  it('accepts and rejects', () => {
    expect(checkSourceParams('olp_sales_summary', { groupBy: 'month', compare: 'previous_year' }, 'chart')).toBeNull();
    expect(checkSourceParams('my_requests', { groupBy: 'month', measure: 'requests', compare: 'previous_year' }, 'chart')).toBeNull();
    expect(checkSourceParams('my_requests', { measure: 'requests', sla: 'overdue', calc: 'pct_of_total' }, 'stat')).toBeNull();
    expect(checkSourceParams('olp_sales_summary', { groupBy: 'zone', compare: 'previous_year' }, 'table')).toMatch(/SourceChart, SourceStat and PivotTable/);
    expect(checkSourceParams('olp_sales_summary', { groupBy: 'month', calc: 'variation_pct' }, 'chart')).toMatch(/needs compare/);
    expect(checkSourceParams('olp_sales_summary', { groupBy: 'zone', calc: 'running_total' }, 'chart')).toMatch(/month or date/);
    expect(checkSourceParams('olp_sales_summary', { groupBy: 'month', calc: 'ytd', agg: 'avg' }, 'chart')).toMatch(/sum or count/);
    expect(checkSourceParams('my_requests', { groupBy: 'month', measure: 'age_days', calc: 'running_total' }, 'chart')).toMatch(/sum or count/);
    expect(checkSourceParams('olp_sales_summary', { drill: 'sales', compare: 'previous_year' }, 'chart')).toMatch(/drill or series/);
    expect(checkSourceParams('olp_sales_summary', { rows: 'zone', columns: 'month', values: 'net_sales', compare: 'previous_year' }, 'pivot')).toMatch(/no columns/);
    expect(checkSourceParams('olp_sales_summary', { groupBy: 'month', compare: 'last_week' }, 'chart')).toMatch(/invalid parameters/);
  });

  it('every model source declares a date dimension and the default lookback applies', () => {
    expect(MY_REQUESTS_MODEL.dateDimension).toBe('date');
    expect(OLP_SALES_MODEL.dateDimension).toBe('date');
  });
});

// ---------------------------------------------------------------------------
// End to end: the OLP year-over-year chart reads each period with the viewer identity
// ---------------------------------------------------------------------------

const OLP = 3;
const seller: Viewer = { userId: 'u-sell', email: 's@olp.com', role: 'user', companyIds: [OLP] };
const outsider: Viewer = { userId: 'u-gss', email: 'g@gss.com', role: 'user', companyIds: [8] };
const salesEntry: CatalogEntry = {
  id: 2,
  key: 'olp_sales_summary',
  label: 'x',
  description: null,
  ownerArea: 'x',
  companyScope: 'fixed',
  companyId: OLP,
  allowedColumns: ['company', 'zone', 'month', 'date', 'net_sales', 'invoices', 'gross_profit'],
  excludedColumns: [],
  rowFilter: 'x',
  maxRows: 50,
  active: true,
};
const rules: AccessRule[] = [{ sourceId: 2, companyId: OLP, departmentId: 8, subprocessId: null, userRole: null, userId: null }];
const docs = [
  { DocEntry: 1, DocNum: 1, DocDate: '2025-11-03', CardName: 'A', DocTotal: 100, VatSum: 0, GrossProfit: 999 },
  { DocEntry: 2, DocNum: 2, DocDate: '2026-11-10', CardName: 'B', DocTotal: 300, VatSum: 0 },
];

function deps(viewer: Viewer): InteractiveDeps & { events: AuditEvent[]; rt: SourceRuntime } {
  const events: AuditEvent[] = [];
  const rt: SourceRuntime = {
    query: vi.fn(async () => []),
    sapGetAll: vi.fn(async (_c: number, path: string) => {
      if (path.startsWith('SalesPersons')) return [];
      if (!path.startsWith('Invoices')) return [];
      const [, from, to] = /DocDate ge '([\d-]+)' and DocDate le '([\d-]+)'/.exec(path) ?? [];
      return docs.filter((d) => d.DocDate >= from && d.DocDate <= to);
    }) as SourceRuntime['sapGetAll'],
    sapEnabled: true,
  };
  const catalog = new Map([[salesEntry.key, salesEntry]]);
  return {
    catalog,
    allowedKeys: allowedSourceKeys([...catalog.values()], rules, { userId: viewer.userId, role: viewer.role, companyIds: viewer.companyIds, departmentIds: viewer === seller ? [8] : [], subprocesses: [] }),
    runtime: rt,
    log: async (e) => void events.push(e),
    pageId: 2,
    today: new Date('2026-12-10T12:00:00Z'),
    events,
    rt,
  };
}

const page = parsePageDefinition(
  [
    'root = Stack([dates, yoy])',
    'dates = DateRange("date", "Fecha", 6)',
    'yoy = SourceChart("olp_sales_summary", {groupBy: "month", compare: "previous_year"}, "line", "Venta neta por mes vs año anterior")',
  ].join('\n')
);
if (!page.ok) throw new Error(page.reason);

describe('year over year on a page', () => {
  it('two SAP reads (current and previous year), aligned by month, no sensitive field', async () => {
    if (!page.ok) return;
    const d = deps(seller);
    const r = await resolveInteractive(seller, page.root, { ...EMPTY_STATE }, d);
    expect(r.blocks[0].leaf).toMatchObject({
      kind: 'chart',
      labels: ['Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic'],
      series: [
        { name: '2026', values: [0, 0, 0, 0, 300, 0] },
        { name: '2025', values: [0, 0, 0, 0, 100, 0] },
      ],
    });
    const invoicePaths = (d.rt.sapGetAll as ReturnType<typeof vi.fn>).mock.calls.map((c) => String(c[1])).filter((p) => p.startsWith('Invoices'));
    expect(invoicePaths.some((p) => p.includes("DocDate ge '2025-07-01' and DocDate le '2025-12-10'"))).toBe(true);
    expect(JSON.stringify({ ...r, refreshedAt: '' })).not.toMatch(/999|GrossProfit/);
    expect(d.events.filter((e) => e.event === 'query')).toHaveLength(2);
  });

  it('a viewer outside OLP gets a notice and SAP is never called', async () => {
    if (!page.ok) return;
    const d = deps(outsider);
    const r = await resolveInteractive(outsider, page.root, { ...EMPTY_STATE }, d);
    expect(r.blocks[0].leaf).toMatchObject({ kind: 'notice' });
    expect(d.rt.sapGetAll).not.toHaveBeenCalled();
  });
});
