import { describe, expect, it, vi } from 'vitest';
import { allowedSourceKeys } from '../access-rules';
import { parsePageDefinition, validatePageDefinition } from '../definition';
import { buildDashboardWorkbook } from '../export-xlsx';
import {
  EMPTY_STATE,
  filtersForBlock,
  parseDashboardState,
  resolveInteractive,
  toggleCrossFilter,
  toggleCrossFilterCell,
  type DashboardState,
  type InteractiveDeps,
} from '../interactive';
import {
  aggregate,
  drillState,
  effectiveModel,
  pivot,
  QueryValidationError,
  validateFilters,
  validatePivotConfig,
  validateQuery,
  type FactRow,
  type SourceModel,
} from '../model';
import { departmentOf, zoneOf } from '../sources/colombia-regions';
import { buildOlpFacts, OLP_SALES_MODEL } from '../sources/olp-sales-model';
import { checkPageFilter, checkSourceParams, type SourceRuntime } from '../sources/registry';
import type { AuditEvent } from '../resolve';
import type { AccessRule, CatalogEntry, Viewer } from '../types';

const OLP = 3;
const GSS = 8;

const ALL_OLP_COLUMNS = ['company', 'zone', 'department', 'city', 'salesperson', 'customer', 'invoice', 'product', 'month', 'date', 'net_sales', 'invoices', 'units'];
const model = effectiveModel(OLP_SALES_MODEL, ALL_OLP_COLUMNS);

const facts: FactRow[] = [
  { company: 'OLP', zone: 'Caribe', salesperson: 'Ana', customer: 'C1', invoice: 'FV 1', month: '2026-10', date: '2026-10-05', doc: 'FV1', net_sales: 100 },
  { company: 'OLP', zone: 'Caribe', salesperson: 'Ana', customer: 'C2', invoice: 'FV 2', month: '2026-11', date: '2026-11-05', doc: 'FV2', net_sales: 300 },
  { company: 'OLP', zone: 'Andina', salesperson: 'Luis', customer: 'C3', invoice: 'FV 3', month: '2026-11', date: '2026-11-20', doc: 'FV3', net_sales: 50 },
  { company: 'OLP', zone: 'Andina', salesperson: 'Luis', customer: 'C3', invoice: 'NC 4', month: '2026-11', date: '2026-11-25', doc: 'NC4', net_sales: -20 },
  { company: 'OLP', zone: 'Pacífico', salesperson: 'Ana', customer: 'C4', invoice: 'FV 5', month: '2026-12', date: '2026-12-01', doc: 'FV5', net_sales: 400 },
];

describe('source contract: validation against the declaration', () => {
  it('the catalog allow-list and the sensitive pattern trim the model', () => {
    const trimmed = effectiveModel(
      { ...OLP_SALES_MODEL, measures: [...OLP_SALES_MODEL.measures, { key: 'gross_profit', label: 'Utilidad', aggregations: ['sum'], defaultAggregation: 'sum', format: 'money' }] },
      ['zone', 'customer', 'net_sales', 'gross_profit']
    );
    expect(trimmed.dimensions.map((d) => d.key)).toEqual(['zone', 'customer']);
    expect(trimmed.measures.map((m) => m.key)).toEqual(['net_sales']);
    // Hierarchies keep only allowed levels (and need at least two).
    expect(trimmed.hierarchies.map((h) => h.levels)).toEqual([['zone', 'customer'], ['zone', 'customer']]);
  });

  it('rejects unknown, non-filterable and sensitive filters', () => {
    expect(() => validateFilters(model, [{ dimension: 'gross_profit', values: ['1'] }])).toThrow(QueryValidationError);
    expect(() => validateFilters(model, [{ dimension: 'invoice', values: ['FV 1'] }])).toThrow(/not filterable/);
    expect(() => validateFilters(model, [{ dimension: 'zone', values: [] }])).toThrow(QueryValidationError);
    expect(() => validateFilters(model, [{ dimension: 'zone', values: Array.from({ length: 51 }, (_, i) => `z${i}`) }])).toThrow(/too many/);
    expect(validateFilters(model, [{ dimension: 'zone', values: ['Caribe'] }])).toEqual([{ dimension: 'zone', values: ['Caribe'] }]);
  });

  it('rejects unknown group-by, measures and aggregations not declared', () => {
    expect(() => validateQuery(model, { groupBy: ['cost'], measures: [{ key: 'net_sales', agg: 'sum' }] }, 50)).toThrow(QueryValidationError);
    expect(() => validateQuery(model, { groupBy: ['zone'], measures: [{ key: 'margin', agg: 'sum' }] }, 50)).toThrow(QueryValidationError);
    expect(() => validateQuery(model, { groupBy: ['zone'], measures: [{ key: 'invoices', agg: 'sum' }] }, 50)).toThrow(/aggregation not allowed/);
    expect(() => validateQuery(model, { groupBy: ['zone', 'month', 'customer'], measures: [{ key: 'net_sales', agg: 'sum' }] }, 50)).toThrow(/too many/);
    const q = validateQuery(model, { groupBy: ['zone'], measures: [{ key: 'net_sales', agg: 'sum' }], limit: 9999 }, 50);
    expect(q.limit).toBe(50);
  });

  it('a date range is limited by the model (3 months for line-level facts)', () => {
    expect(() =>
      validateQuery(model, { groupBy: ['product'], measures: [{ key: 'units', agg: 'sum' }], dateRange: { from: '2026-01-01', to: '2026-12-31' } }, 50)
    ).toThrow(/3 months/);
    expect(() => validateQuery(model, { measures: [{ key: 'net_sales', agg: 'sum' }], dateRange: { from: '2026-12-01', to: '2026-11-01' } }, 50)).toThrow();
  });

  it('page params, filters and pivot are validated on save', () => {
    expect(checkSourceParams('olp_sales_summary', { groupBy: 'zone', measure: 'invoices', agg: 'sum' })).toMatch(/aggregation/);
    expect(checkSourceParams('olp_sales_summary', { rows: 'zone' }, 'pivot')).toMatch(/rows, values/);
    expect(checkSourceParams('olp_sales_summary', { rows: 'zone', columns: 'zone', values: 'net_sales' }, 'pivot')).toMatch(/differ/);
    expect(checkSourceParams('olp_sales_summary', { rows: 'zone', columns: 'month', values: 'net_sales', agg: 'avg' }, 'pivot')).toBeNull();
    expect(checkPageFilter({ filter: 'values', dimension: 'zone' }, ['olp_sales_summary'])).toBeNull();
    expect(checkPageFilter({ filter: 'values', dimension: 'zone' }, ['my_requests'])).toMatch(/no source/);
    expect(checkPageFilter({ filter: 'values', dimension: 'invoice' }, ['olp_sales_summary'])).toMatch(/no source/);
    expect(checkPageFilter({ filter: 'date', dimension: 'date' }, ['my_requests'])).toBeNull();
    const spec = (extra: string) => `root = Stack([f, c])\nf = ${extra}\nc = SourceChart("olp_sales_summary", {groupBy: "zone"}, "bar")`;
    const deps = { allowedSourceKeys: new Set(['olp_sales_summary']), checkParams: checkSourceParams, checkFilter: checkPageFilter };
    expect(validatePageDefinition(spec('Slicer("zone", "Zona")'), deps).ok).toBe(true);
    expect(validatePageDefinition(spec('Slicer("cost", "Costo")'), deps)).toMatchObject({ ok: false, status: 400 });
    expect(validatePageDefinition(spec('DateRange("date", "Fecha", 25)'), deps)).toMatchObject({ ok: false });
  });
});

describe('cross-filter state', () => {
  it('a click adds a filter for the other blocks; the same click clears it; one per block', () => {
    let state = toggleCrossFilter([], { dimension: 'zone', value: 'Caribe', origin: 1 });
    expect(state).toEqual([{ dimension: 'zone', value: 'Caribe', origin: 1 }]);
    state = toggleCrossFilter(state, { dimension: 'zone', value: 'Andina', origin: 1 });
    expect(state).toEqual([{ dimension: 'zone', value: 'Andina', origin: 1 }]);
    state = toggleCrossFilter(state, { dimension: 'salesperson', value: 'Ana', origin: 2 });
    expect(state).toHaveLength(2);
    state = toggleCrossFilter(state, { dimension: 'zone', value: 'Andina', origin: 1 });
    expect(state).toEqual([{ dimension: 'salesperson', value: 'Ana', origin: 2 }]);
  });

  it('a heatmap cell filters both dimensions; the same cell clears them; a row click replaces them', () => {
    const row = { dimension: 'process', value: 'Compras', origin: 3 };
    const col = { dimension: 'week', value: 'Sem 50 · 7 dic', origin: 3 };
    let state = toggleCrossFilterCell([{ dimension: 'zone', value: 'Caribe', origin: 1 }], row, col);
    expect(state).toEqual([{ dimension: 'zone', value: 'Caribe', origin: 1 }, row, col]);
    expect(filtersForBlock({ filters: [], crossFilters: state }, 0)).toEqual([
      { dimension: 'zone', values: ['Caribe'] },
      { dimension: 'process', values: ['Compras'] },
      { dimension: 'week', values: ['Sem 50 · 7 dic'] },
    ]);
    expect(toggleCrossFilterCell(state, row, col)).toEqual([{ dimension: 'zone', value: 'Caribe', origin: 1 }]);
    // A row-header click of the same block replaces the cell filter (the same row toggles off).
    state = toggleCrossFilter(state, { dimension: 'process', value: 'Pagos', origin: 3 });
    expect(state).toEqual([{ dimension: 'zone', value: 'Caribe', origin: 1 }, { dimension: 'process', value: 'Pagos', origin: 3 }]);
  });

  it('the origin block is not filtered by its own click; slicers and clicks intersect', () => {
    const s = { filters: [{ dimension: 'zone', values: ['Caribe', 'Andina'] }], crossFilters: [{ dimension: 'zone', value: 'Caribe', origin: 0 }] };
    expect(filtersForBlock(s, 0)).toEqual([{ dimension: 'zone', values: ['Caribe', 'Andina'] }]);
    expect(filtersForBlock(s, 1)).toEqual([{ dimension: 'zone', values: ['Caribe'] }]);
  });

  it('parses the browser state and rejects bad shapes', () => {
    expect(parseDashboardState(undefined)).toEqual(EMPTY_STATE);
    expect(() => parseDashboardState({ filters: [{ dimension: 'Zone; DROP', values: ['x'] }] })).toThrow(QueryValidationError);
    expect(() => parseDashboardState({ dateRange: { from: '2026-02-30', to: '2026-03-01' } })).toThrow();
    expect(() => parseDashboardState({ drill: { x: ['a'] } })).toThrow();
    expect(() => parseDashboardState({ crossFilters: [{ dimension: 'zone', value: 'x'.repeat(200), origin: 0 }] })).toThrow();
    expect(parseDashboardState({ pivots: { 3: { rows: 'zone', columns: '', values: 'net_sales', agg: 'avg' } } }).pivots['3']).toEqual({
      rows: 'zone',
      columns: null,
      values: 'net_sales',
      agg: 'avg',
    });
  });
});

describe('aggregation and pivot math', () => {
  it('groups with sum and counts distinct documents', () => {
    const r = aggregate(model, facts, {
      groupBy: ['zone'],
      measures: [
        { key: 'net_sales', agg: 'sum' },
        { key: 'invoices', agg: 'count' },
      ],
      filters: [],
      dateRange: null,
      limit: 10,
    });
    expect(r.rows).toEqual([
      { keys: ['Caribe'], values: [400, 2] },
      { keys: ['Pacífico'], values: [400, 1] },
      { keys: ['Andina'], values: [30, 2] },
    ]);
    expect(r.totals).toEqual([830, 5]);
  });

  it('month dimensions sort chronologically and honor filters and date range', () => {
    const r = aggregate(model, facts, {
      groupBy: ['month'],
      measures: [{ key: 'net_sales', agg: 'sum' }],
      filters: [{ dimension: 'salesperson', values: ['Ana'] }],
      dateRange: { from: '2026-11-01', to: '2026-12-31' },
      limit: 10,
    });
    expect(r.rows).toEqual([
      { keys: ['2026-11'], values: [300] },
      { keys: ['2026-12'], values: [400] },
    ]);
  });

  it('pivot computes cells, row/column subtotals and grand total for every aggregation', () => {
    const cfg = validatePivotConfig(model, { rows: 'salesperson', columns: 'zone', values: 'net_sales', agg: 'sum' });
    const p = pivot(model, facts, cfg, [], null, 50);
    expect(p.columnKeys).toEqual(['Caribe', 'Pacífico', 'Andina']);
    expect(p.rows).toEqual([
      { key: 'Ana', cells: [400, 400, 0], total: 800 },
      { key: 'Luis', cells: [0, 0, 30], total: 30 },
    ]);
    expect(p.columnTotals).toEqual([400, 400, 30]);
    expect(p.grandTotal).toBe(830);

    const avg = pivot(model, facts, { ...cfg, agg: 'avg' }, [], null, 50);
    expect(avg.rows.find((r) => r.key === 'Ana')!.total).toBeCloseTo(800 / 3);
    expect(avg.grandTotal).toBeCloseTo(830 / 5);
    const min = pivot(model, facts, { ...cfg, agg: 'min' }, [], null, 50);
    expect(min.grandTotal).toBe(-20);
    const max = pivot(model, facts, { ...cfg, agg: 'max' }, [], null, 50);
    expect(max.rows.find((r) => r.key === 'Luis')!.total).toBe(50);
    const count = pivot(model, facts, { ...cfg, agg: 'count' }, [], null, 50);
    expect(count.grandTotal).toBe(5);
  });

  it('pivot rejects fields outside the declaration', () => {
    expect(() => validatePivotConfig(model, { rows: 'cost', values: 'net_sales' })).toThrow(QueryValidationError);
    expect(() => validatePivotConfig(model, { rows: 'zone', values: 'gross_profit' })).toThrow(QueryValidationError);
    expect(() => validatePivotConfig(model, { rows: 'zone', values: 'invoices', agg: 'avg' })).toThrow(QueryValidationError);
  });
});

describe('drill-down hierarchy', () => {
  it('walks company > zone > salesperson > customer > document', () => {
    expect(drillState(model, 'sales', []).level).toBe('company');
    const s = drillState(model, 'sales', ['OLP', 'Caribe']);
    expect(s.level).toBe('salesperson');
    expect(s.filters).toEqual([
      { dimension: 'company', values: ['OLP'] },
      { dimension: 'zone', values: ['Caribe'] },
    ]);
    expect(drillState(model, 'sales', ['a', 'b', 'c', 'd']).atLeaf).toBe(true);
    expect(() => drillState(model, 'sales', ['a', 'b', 'c', 'd', 'e'])).toThrow(/too deep/);
    expect(() => drillState(model, 'payroll', [])).toThrow(QueryValidationError);
  });
});

describe('OLP zone mapping', () => {
  it('maps the ship-to department (DANE) to its natural region', () => {
    expect(zoneOf('CO', '52')).toBe('Pacífico');
    expect(zoneOf('CO', '5')).toBe('Andina');
    expect(zoneOf('CO', '08')).toBe('Caribe');
    expect(zoneOf('EC', '01')).toBe('Exterior');
    expect(zoneOf(null, null)).toBe('Sin zona');
    expect(departmentOf('CO', '25')).toBe('Cundinamarca');
    const rows = buildOlpFacts(
      [{ DocEntry: 1, DocNum: 7, DocDate: '2026-12-09T00:00:00Z', CardName: 'X', SalesPersonCode: 7, DocTotal: 60_937_500, VatSum: 0, WTAmount: 1_906_250, TaxExtension: { StateS: '52', CityS: 'IPIALES', CountryS: 'CO' } }],
      [],
      new Map([[7, 'Mabel']]),
      false
    );
    expect(rows[0]).toMatchObject({ zone: 'Pacífico', department: 'Nariño', city: 'Ipiales', salesperson: 'Mabel', month: '2026-12', net_sales: 62_843_750 });
  });
});

// ---------------------------------------------------------------------------
// End to end (fake runtime): permissions, caps, export
// ---------------------------------------------------------------------------

function entry(over: Partial<CatalogEntry> & Pick<CatalogEntry, 'id' | 'key'>): CatalogEntry {
  return {
    label: over.key,
    description: null,
    ownerArea: 'x',
    companyScope: 'viewer',
    companyId: null,
    allowedColumns: [],
    excludedColumns: [],
    rowFilter: 'x',
    maxRows: 200,
    active: true,
    ...over,
  };
}

const salesEntry = entry({ id: 2, key: 'olp_sales_summary', companyScope: 'fixed', companyId: OLP, allowedColumns: [...ALL_OLP_COLUMNS, 'gross_profit'], maxRows: 3 });
const requestsEntry = entry({
  id: 1,
  key: 'my_requests',
  allowedColumns: ['id', 'subject', 'process', 'company', 'status', 'created_at', 'age_days', 'group', 'count', 'month', 'date', 'request', 'requests'],
});
const catalog = new Map([
  [salesEntry.key, salesEntry],
  [requestsEntry.key, requestsEntry],
]);
const rules: AccessRule[] = [
  { sourceId: 1, companyId: null, departmentId: null, subprocessId: null, userRole: null, userId: null },
  { sourceId: 2, companyId: OLP, departmentId: 8, subprocessId: null, userRole: null, userId: null },
];
const seller: Viewer = { userId: 'u-sell', email: 's@olp.com', role: 'user', companyIds: [OLP] };
const outsider: Viewer = { userId: 'u-gss', email: 'g@gss.com', role: 'user', companyIds: [GSS] };

const sapDocs = [
  { DocEntry: 1, DocNum: 1, DocDate: '2026-11-03', CardName: 'Cliente A', SalesPersonCode: 1, DocTotal: 100, VatSum: 0, TaxExtension: { StateS: '08', CountryS: 'CO', CityS: 'BARRANQUILLA' }, GrossProfit: 999 },
  { DocEntry: 2, DocNum: 2, DocDate: '2026-11-10', CardName: 'Cliente B', SalesPersonCode: 2, DocTotal: 200, VatSum: 0, TaxExtension: { StateS: '11', CountryS: 'CO', CityS: 'BOGOTA' } },
  { DocEntry: 3, DocNum: 3, DocDate: '2026-12-01', CardName: 'Cliente C', SalesPersonCode: 1, DocTotal: 300, VatSum: 0, TaxExtension: { StateS: '76', CountryS: 'CO', CityS: 'CALI' } },
  { DocEntry: 4, DocNum: 4, DocDate: '2026-12-02', CardName: 'Cliente D', SalesPersonCode: 2, DocTotal: 50, VatSum: 0, TaxExtension: { StateS: '13', CountryS: 'CO', CityS: 'CARTAGENA' } },
  { DocEntry: 5, DocNum: 5, DocDate: '2026-12-03', CardName: 'Cliente E', SalesPersonCode: 2, DocTotal: 70, VatSum: 0, TaxExtension: { StateS: '52', CountryS: 'CO', CityS: 'PASTO' } },
];

function runtime(): SourceRuntime {
  return {
    query: vi.fn(async () => [
      { id: 1, subject: 'S1', process: 'Compras', company: 'GSS', status: 'Abierto', created_at: new Date('2026-12-01T00:00:00Z'), age_days: 9 },
    ]),
    sapGetAll: vi.fn(async (_c: number, path: string) => {
      if (path.startsWith('SalesPersons')) return [{ SalesEmployeeCode: 1, SalesEmployeeName: 'Ana' }, { SalesEmployeeCode: 2, SalesEmployeeName: 'Luis' }];
      if (path.startsWith('Invoices')) return sapDocs;
      return [];
    }) as SourceRuntime['sapGetAll'],
    sapEnabled: true,
  };
}

const page = parsePageDefinition(
  [
    'root = Stack([filters, kpi, byZone, drill, pivotT, mine])',
    'filters = Stack([zone, dates], "row")',
    'zone = Slicer("zone", "Zona")',
    'dates = DateRange("date", "Fecha", 3)',
    'kpi = SourceStat("olp_sales_summary", {measure: "net_sales", sparkline: true}, "Venta neta")',
    'byZone = SourceChart("olp_sales_summary", {groupBy: "zone"}, "bar", "Por zona")',
    'drill = SourceChart("olp_sales_summary", {drill: "sales"}, "barH", "Explorar")',
    'pivotT = PivotTable("olp_sales_summary", {rows: "salesperson", columns: "month", values: "net_sales", agg: "sum"}, "Pivote")',
    'mine = SourceTable("my_requests", {view: "list"}, "Mis solicitudes")',
  ].join('\n')
);
if (!page.ok) throw new Error(page.reason);

function deps(viewer: Viewer, mode: 'view' | 'export' = 'view'): InteractiveDeps & { events: AuditEvent[]; rt: SourceRuntime } {
  const events: AuditEvent[] = [];
  const rt = runtime();
  return {
    catalog,
    allowedKeys: allowedSourceKeys([...catalog.values()], rules, { userId: viewer.userId, role: viewer.role, companyIds: viewer.companyIds, departmentIds: viewer === seller ? [8] : [], subprocesses: [] }),
    runtime: rt,
    log: async (e) => void events.push(e),
    pageId: 2,
    mode,
    today: new Date('2026-12-10T12:00:00Z'),
    events,
    rt,
  };
}

const state = (over: Partial<DashboardState> = {}): DashboardState => ({ ...EMPTY_STATE, ...over });

describe('interactive resolution (viewer identity, filters, caps, export)', () => {
  it('filters, cross-filter, drill and pivot for an allowed viewer; one audited data access per source', async () => {
    if (!page.ok) return;
    const d = deps(seller);
    const r = await resolveInteractive(seller, page.root, state({ crossFilters: [{ dimension: 'zone', value: 'Caribe', origin: 1 }] }), d);
    const [kpi, byZone, drill, pv] = r.blocks;
    expect(byZone.interaction).toMatchObject({ mode: 'filter', dimension: 'zone' });
    // maxRows of the catalog (3) caps the zone chart.
    expect(byZone.leaf).toMatchObject({ kind: 'chart', labels: ['Pacífico', 'Andina', 'Caribe'] });
    // The KPI is cross-filtered by the click on "Caribe" (100 + 50).
    expect(kpi.leaf).toMatchObject({ kind: 'stat', value: '$ 150' });
    expect(drill.interaction).toMatchObject({ mode: 'drill', dimension: 'company' });
    expect(drill.drill?.levels.map((l) => l.key)).toEqual(['company', 'zone', 'salesperson', 'customer', 'invoice']);
    expect(pv.pivot?.grandTotal).toBe(150);
    expect(r.slicers[0]).toMatchObject({ kind: 'values', dimension: 'zone', values: ['Andina', 'Caribe', 'Pacífico'] });
    expect(r.slicers[1]).toMatchObject({ kind: 'date', range: { from: '2026-10-01', to: '2026-12-10' } });
    const queries = d.events.filter((e) => e.event === 'query');
    expect(queries.filter((q) => q.sourceKey === 'olp_sales_summary')).toHaveLength(1);
    // Only declared fields leave the server (GrossProfit is never in a block).
    expect(JSON.stringify({ ...r, refreshedAt: '' })).not.toMatch(/999|GrossProfit|gross_profit/);
  });

  it('a drill path moves one level down and the leaf level cross-filters instead', async () => {
    if (!page.ok) return;
    const r = await resolveInteractive(seller, page.root, state({ drill: { 2: ['ONE LATAM PHARMA', 'Andina'] } }), deps(seller));
    expect(r.blocks[2].interaction).toMatchObject({ mode: 'drill', dimension: 'salesperson', keys: ['Luis'] });
    const leaf = await resolveInteractive(seller, page.root, state({ drill: { 2: ['ONE LATAM PHARMA', 'Andina', 'Luis', 'Cliente B'] } }), deps(seller));
    expect(leaf.blocks[2].interaction).toBeUndefined();
    expect(leaf.blocks[2].leaf).toMatchObject({ kind: 'chart', labels: ['FV 2'] });
  });

  it('an unknown or sensitive filter from the browser is rejected per block, not applied', async () => {
    if (!page.ok) return;
    const d = deps(seller);
    const r = await resolveInteractive(seller, page.root, state({ filters: [{ dimension: 'gross_profit', values: ['1'] }] }), d);
    expect(r.blocks[1].ignored).toEqual(['gross_profit']);
    expect(r.blocks[1].leaf).toMatchObject({ kind: 'chart' });
    const bad = await resolveInteractive(seller, page.root, state({ pivots: { 3: { rows: 'cost' } } }), d);
    expect(bad.blocks[3].leaf).toMatchObject({ kind: 'notice' });
  });

  it('a viewer outside OLP gets notices, SAP is never called and nothing is exported', async () => {
    if (!page.ok) return;
    const d = deps(outsider, 'export');
    const r = await resolveInteractive(outsider, page.root, state(), d);
    expect(d.rt.sapGetAll).not.toHaveBeenCalled();
    for (const b of r.blocks.slice(0, 4)) {
      expect(b.leaf).toMatchObject({ kind: 'notice' });
      expect(b.export).toBeUndefined();
    }
    expect(r.slicers[0].values).toEqual([]);
    expect(d.events.filter((e) => e.event === 'denied').length).toBeGreaterThanOrEqual(4);
    const wb = await buildDashboardWorkbook('Ventas', r, { viewerEmail: outsider.email, filtersText: 'Sin filtros', generatedAt: new Date() });
    expect(wb.summary.rows).toBe(1); // only the viewer's own my_requests row
  });

  it('export respects the catalog row cap and keeps the filters', async () => {
    if (!page.ok) return;
    const r = await resolveInteractive(seller, page.root, state({ filters: [{ dimension: 'zone', values: ['Caribe', 'Andina', 'Pacífico'] }] }), deps(seller, 'export'));
    const byZone = r.blocks[1];
    expect(byZone.export?.rows.length).toBeLessThanOrEqual(3);
    expect(byZone.export?.columns.map((c) => c.label)).toEqual(['Zona', 'Venta neta (sin IVA)']);
    const drill = r.blocks[2];
    expect(drill.export?.rows).toEqual([['ONE LATAM PHARMA', 720]]);
    const wb = await buildDashboardWorkbook('Ventas', r, { viewerEmail: seller.email, filtersText: 'Zona: Caribe', generatedAt: new Date() });
    expect(wb.buffer.byteLength).toBeGreaterThan(1000);
    expect(wb.summary.sheets).toBeGreaterThanOrEqual(4);
  });

  it('a date range wider than 3 months with units/product is refused with a clear notice', async () => {
    const p = parsePageDefinition('root = Stack([d, t])\nd = DateRange("date", "Fecha")\nt = SourceTable("olp_sales_summary", {groupBy: "product", months: 3})');
    if (!p.ok) throw new Error(p.reason);
    const r = await resolveInteractive(seller, p.root, state({ dateRange: { from: '2026-01-01', to: '2026-12-10' } }), deps(seller));
    expect(r.blocks[0].leaf).toMatchObject({ kind: 'notice', text: expect.stringContaining('máximo 3 meses') });
  });
});

// Keeps the SourceModel type referenced for readers of this file.
export type { SourceModel };
