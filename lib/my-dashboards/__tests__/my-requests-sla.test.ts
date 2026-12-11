import { describe, expect, it, vi } from 'vitest';
import { allowedSourceKeys } from '../access-rules';
import { parsePageDefinition } from '../definition';
import { EMPTY_STATE, resolveInteractive, type DashboardState, type InteractiveDeps } from '../interactive';
import { DUE_BUCKETS } from '../../requests-general/sla';
import * as mcp from '../../../mcp/src/tools/dashboardsPolicy';
import { aggregate, effectiveModel, pivot, type FactRow } from '../model';
import { buildMyRequestsFactsQuery, MY_REQUESTS_MODEL, SLA_PARAM, slaBlockFilters, slaOfRow, toMyRequestsFacts } from '../sources/my-requests';
import { checkSourceParams, type SourceRuntime } from '../sources/registry';
import type { AuditEvent } from '../resolve';
import type { AccessRule, CatalogEntry, Viewer } from '../types';

/**
 * ANS (SLA) of my_requests (Nicolás Rivera, 2026-12-10): sla_status and days_to_due follow the
 * same rule as the request lists (lib/requests-general/sla.ts), in Bogotá time.
 */

const GSS = 8;
const viewer: Viewer = { userId: 'u-ana', email: 'ana@gsslatam.com', role: 'user', companyIds: [GSS] };
// DB values: UTC fields = Bogotá wall clock (mssql useUTC).
const wall = (s: string) => new Date(`${s}Z`);

describe('sla_status of a request row (timezone COT)', () => {
  const row = (over: Record<string, unknown>) => ({ created_at: wall('2026-12-09T08:00:00'), status_req: 1, sla_value: 11, sla_unit: 'business_hours', sla_warn_pct: null, ...over });

  it('reads "now" in Bogotá (UTC-5), not UTC', () => {
    // 2026-12-10T12:00Z = 07:00 in Bogotá: 9 h elapsed, 2 h left, due today (in UTC it would already be overdue).
    expect(slaOfRow(row({}), new Date('2026-12-10T12:00:00Z'))).toEqual({ sla_status: 'Vence hoy', days_to_due: 0.2 });
    // 2026-12-09T23:00Z = 18:00 in Bogotá: nothing left today, due tomorrow.
    expect(slaOfRow(row({}), new Date('2026-12-09T23:00:00Z')).sla_status).toBe('Vence en ≤3 días');
    // Calendar clock across midnight: 22:00 in Bogotá (03:00Z next day), due at 04:00 tomorrow.
    expect(slaOfRow(row({ sla_value: 20, sla_unit: 'calendar_hours' }), new Date('2026-12-10T03:00:00Z')).sla_status).toBe('Vence en ≤3 días');
  });

  it('pauses (FOR JSON, Bogotá wall clock without zone), stopped clock and no SLA', () => {
    const now = new Date('2026-12-09T15:00:00Z'); // 10:00 in Bogotá
    const paused = row({ sla_value: 1, sla_pauses: JSON.stringify([{ paused_at: '2026-12-09T08:00:00', resumed_at: '2026-12-09T09:30:00.123' }]) });
    expect(slaOfRow(paused, now).sla_status).toBe('Vence hoy');
    expect(slaOfRow(row({ sla_value: 1 }), now)).toEqual({ sla_status: 'Vencida', days_to_due: -0.1 });
    expect(slaOfRow(row({ status_req: 7 }), now)).toEqual({ sla_status: 'ANS en pausa', days_to_due: null });
    expect(slaOfRow(row({ sla_value: null, sla_unit: null }), now)).toEqual({ sla_status: 'Sin ANS', days_to_due: null });
    expect(slaOfRow(row({ sla_pauses: 'not json' }), now).sla_status).toBe('Vence en ≤3 días');
  });

  it('the facts query keeps the viewer scope and reads the SLA like the inbox', () => {
    const q = buildMyRequestsFactsQuery(viewer, { role: 'any', months: 12 }, 5000);
    expect(q.text).toContain('COALESCE(rg.sla_value, pc.sla_value) AS sla_value');
    expect(q.text).toContain('FROM request_sla_pause sp WHERE sp.id_request_general = rg.id FOR JSON PATH');
    expect(q.text).toContain('rg.id_requester = @viewer_id');
    expect(q.text).toContain('READ UNCOMMITTED');
    expect(q.inputs).toContainEqual({ name: 'viewer_id', type: 'nvarchar', value: 'u-ana' });
  });
});

describe('sla params and model', () => {
  it('the sla param pattern lists exactly the buckets (app and MCP)', () => {
    expect(SLA_PARAM.source).toBe(`^(${DUE_BUCKETS.join('|')})(,(${DUE_BUCKETS.join('|')})){0,${DUE_BUCKETS.length - 1}}$`);
    expect(mcp.SLA_PARAM.source).toBe(SLA_PARAM.source);
  });

  it('sla block filter takes bucket codes only', () => {
    expect(slaBlockFilters({ sla: 'overdue' })).toEqual([{ dimension: 'sla_status', values: ['Vencida'] }]);
    expect(slaBlockFilters({ sla: 'due_today,due_soon' })).toEqual([{ dimension: 'sla_status', values: ['Vence hoy', 'Vence en ≤3 días'] }]);
    expect(slaBlockFilters({})).toEqual([]);
    expect(checkSourceParams('my_requests', { sla: 'overdue,due_soon' }, 'stat')).toBeNull();
    expect(checkSourceParams('my_requests', { sla: 'late' }, 'stat')).toMatch(/invalid parameters/);
    expect(checkSourceParams('my_requests', { sla: "overdue' OR 1=1" }, 'stat')).toMatch(/invalid parameters/);
  });

  it('series only on charts, different from groupBy; sort asc/desc', () => {
    expect(checkSourceParams('my_requests', { groupBy: 'process', series: 'sla_status' }, 'chart')).toBeNull();
    expect(checkSourceParams('my_requests', { groupBy: 'process', series: 'sla_status' }, 'table')).toMatch(/series/);
    expect(checkSourceParams('my_requests', { groupBy: 'process', series: 'process' }, 'chart')).toMatch(/series/);
    expect(checkSourceParams('my_requests', { groupBy: 'request', measure: 'days_to_due', sort: 'asc' }, 'table')).toBeNull();
    expect(checkSourceParams('my_requests', { measure: 'days_to_due', agg: 'sum' }, 'stat')).toMatch(/aggregation not allowed/);
  });

  it('sla_status keeps its declared order in groups, pivots and slicers', () => {
    const facts: FactRow[] = [
      { process: 'Compras', sla_status: 'A tiempo', doc: '1', days_to_due: 5 },
      { process: 'Compras', sla_status: 'A tiempo', doc: '2', days_to_due: 6 },
      { process: 'Compras', sla_status: 'Sin ANS', doc: '3', days_to_due: null },
      { process: 'Pagos', sla_status: 'Vencida', doc: '4', days_to_due: -2 },
      { process: 'Pagos', sla_status: 'Vence hoy', doc: '5', days_to_due: 0.4 },
    ];
    const model = effectiveModel(MY_REQUESTS_MODEL, ['process', 'sla_status', 'requests', 'days_to_due']);
    const g = aggregate(model, facts, { groupBy: ['sla_status'], measures: [{ key: 'requests', agg: 'count' }], filters: [], dateRange: null, limit: 10 });
    expect(g.rows.map((r) => r.keys[0])).toEqual(['Vencida', 'Vence hoy', 'A tiempo', 'Sin ANS']);
    const pv = pivot(model, facts, { rows: 'process', columns: 'sla_status', values: 'requests', agg: 'count' }, [], null, 10);
    expect(pv.columnKeys).toEqual(['Vencida', 'Vence hoy', 'A tiempo', 'Sin ANS']);
    const asc = aggregate(model, facts, { groupBy: ['process'], measures: [{ key: 'days_to_due', agg: 'min' }], filters: [], dateRange: null, limit: 10, sort: 'asc' });
    expect(asc.rows.map((r) => [r.keys[0], r.values[0]])).toEqual([['Pagos', -2], ['Compras', 5]]);
  });
});

// ---------------------------------------------------------------------------
// End to end (fake runtime)
// ---------------------------------------------------------------------------

const ALL_COLUMNS = ['id', 'subject', 'process', 'company', 'status', 'created_at', 'age_days', 'group', 'count', 'month', 'week', 'date', 'request', 'requests', 'sla_status', 'days_to_due'];

function entry(allowedColumns: string[]): CatalogEntry {
  return {
    id: 1,
    key: 'my_requests',
    label: 'my_requests',
    description: null,
    ownerArea: 'x',
    companyScope: 'viewer',
    companyId: null,
    allowedColumns,
    excludedColumns: [],
    rowFilter: 'requester_or_responsible',
    maxRows: 200,
    active: true,
  };
}
const rules: AccessRule[] = [{ sourceId: 1, companyId: null, departmentId: null, subprocessId: null, userRole: null, userId: null }];

// "Now" of the tests: 2026-12-09 10:00 in Bogotá (15:00Z). Created 08:00 → 2 business hours elapsed.
const NOW = new Date('2026-12-09T15:00:00Z');
const sqlRows = [
  { id: 1, subject: 'A', process: 'Compras', company: 'GSS', status: 'Abierto', created_at: wall('2026-12-09T08:00:00'), age_days: 0, status_req: 1, sla_value: 1, sla_unit: 'business_hours' }, // overdue
  { id: 2, subject: 'B', process: 'Compras', company: 'GSS', status: 'Abierto', created_at: wall('2026-12-09T08:00:00'), age_days: 0, status_req: 1, sla_value: 9, sla_unit: 'business_hours' }, // today
  { id: 3, subject: 'C', process: 'Pagos', company: 'GSS', status: 'Abierto', created_at: wall('2026-12-09T08:00:00'), age_days: 0, status_req: 1, sla_value: 20, sla_unit: 'business_hours' }, // soon
  { id: 4, subject: 'D', process: 'Pagos', company: 'GSS', status: 'Abierto', created_at: wall('2026-12-09T08:00:00'), age_days: 0, status_req: 1, sla_value: 90, sla_unit: 'business_hours' }, // on time
  { id: 5, subject: 'E', process: 'Pagos', company: 'GSS', status: 'Abierto', created_at: wall('2026-12-09T08:00:00'), age_days: 0, status_req: 1, sla_value: null, sla_unit: null }, // no SLA
];

function deps(allowedColumns: string[]): InteractiveDeps & { events: AuditEvent[]; rt: SourceRuntime } {
  const events: AuditEvent[] = [];
  const rt: SourceRuntime = { query: vi.fn(async () => sqlRows), sapGetAll: vi.fn(async () => []) as SourceRuntime['sapGetAll'], sapEnabled: true };
  const catalog = new Map([['my_requests', entry(allowedColumns)]]);
  return {
    catalog,
    allowedKeys: allowedSourceKeys([...catalog.values()], rules, { userId: viewer.userId, role: viewer.role, companyIds: viewer.companyIds, departmentIds: [], subprocesses: [] }),
    runtime: rt,
    log: async (e) => void events.push(e),
    pageId: 1,
    today: new Date('2026-12-10T12:00:00Z'),
    events,
    rt,
  };
}
const state = (over: Partial<DashboardState> = {}): DashboardState => ({ ...EMPTY_STATE, ...over });

const page = parsePageDefinition(
  [
    'root = Stack([slicer, kpis, byProcess, drill, detail])',
    'slicer = Slicer("sla_status", "ANS")',
    'kpis = Stack([overdue, soon], "row")',
    'overdue = SourceStat("my_requests", {measure: "requests", sla: "overdue"}, "Vencidas")',
    'soon = SourceStat("my_requests", {measure: "requests", sla: "due_today,due_soon"}, "Por vencer")',
    'byProcess = SourceChart("my_requests", {groupBy: "process", series: "sla_status"}, "stacked", "ANS por proceso")',
    'drill = SourceChart("my_requests", {drill: "sla"}, "bar", "Explorar ANS")',
    'detail = SourceTable("my_requests", {groupBy: "request", measure: "days_to_due", sort: "asc", sla: "overdue,due_today,due_soon,on_time", limit: 50}, "Detalle")',
  ].join('\n')
);
if (!page.ok) throw new Error(page.reason);

describe('ANS on an interactive page', () => {
  it('KPIs, stacked chart, drill, slicer and sorted detail', async () => {
    vi.useFakeTimers({ now: NOW, toFake: ['Date'] });
    try {
      if (!page.ok) return;
      const r = await resolveInteractive(viewer, page.root, state(), deps(ALL_COLUMNS));
      const [overdue, soon, byProcess, drill, detail] = r.blocks;
      expect(overdue.leaf).toMatchObject({ kind: 'stat', value: '1' });
      expect(soon.leaf).toMatchObject({ kind: 'stat', value: '2' });
      expect(byProcess.leaf).toMatchObject({
        kind: 'chart',
        chartType: 'stacked',
        labels: ['Pagos', 'Compras'],
        series: [
          { name: 'Vencida', values: [0, 1] },
          { name: 'Vence hoy', values: [0, 1] },
          { name: 'Vence en ≤3 días', values: [1, 0] },
          { name: 'A tiempo', values: [1, 0] },
          { name: 'Sin ANS', values: [1, 0] },
        ],
      });
      expect(byProcess.interaction).toMatchObject({ mode: 'filter', dimension: 'process' });
      expect(drill.interaction).toMatchObject({ mode: 'drill', dimension: 'sla_status', keys: ['Vencida', 'Vence hoy', 'Vence en ≤3 días', 'A tiempo', 'Sin ANS'] });
      expect(detail.leaf).toMatchObject({ kind: 'table', columns: ['Solicitud', 'Días para vencer', 'Solicitudes', 'Días abierta'] });
      const rows = (detail.leaf as { rows: string[][] }).rows;
      expect(rows.map((x) => x[0])).toEqual(['#1 A', '#2 B', '#3 C', '#4 D']);
      expect(r.slicers[0]).toMatchObject({ dimension: 'sla_status', values: ['Vencida', 'Vence hoy', 'Vence en ≤3 días', 'A tiempo', 'Sin ANS'] });

      // Slicer "A tiempo" ∩ fixed "overdue" = nothing; cross-filter by a bucket applies to the other blocks.
      const filtered = await resolveInteractive(viewer, page.root, state({ filters: [{ dimension: 'sla_status', values: ['A tiempo'] }] }), deps(ALL_COLUMNS));
      expect(filtered.blocks[0].leaf).toMatchObject({ kind: 'stat', value: '0' });
      const cross = await resolveInteractive(viewer, page.root, state({ crossFilters: [{ dimension: 'sla_status', value: 'Vencida', origin: 3 }] }), deps(ALL_COLUMNS));
      expect(cross.blocks[2].leaf).toMatchObject({ labels: ['Compras'], series: [{ name: 'Vencida', values: [1] }] });
    } finally {
      vi.useRealTimers();
    }
  });

  it('fails closed when the catalog does not allow the ANS columns', async () => {
    if (!page.ok) return;
    const old = ALL_COLUMNS.filter((c) => c !== 'sla_status' && c !== 'days_to_due');
    const r = await resolveInteractive(viewer, page.root, state(), deps(old));
    for (const i of [0, 1, 2, 4]) expect(r.blocks[i].leaf).toMatchObject({ kind: 'notice' });
    // The drill keeps only its allowed levels (process › request): no ANS value leaves the server.
    expect(r.blocks[3].drill?.levels.map((l) => l.key)).toEqual(['process', 'request']);
    expect(r.slicers[0].values).toEqual([]);
    expect(JSON.stringify(r)).not.toMatch(/"Vencida"|"Vence hoy"|"A tiempo"/);
  });

  it('facts keep one row per request with the ANS fields', () => {
    const facts = toMyRequestsFacts(sqlRows, NOW);
    expect(facts.map((f) => f.sla_status)).toEqual(['Vencida', 'Vence hoy', 'Vence en ≤3 días', 'A tiempo', 'Sin ANS']);
    expect(facts.map((f) => f.days_to_due)).toEqual([-0.1, 0.8, 2, 9.8, null]);
  });
});

describe('heatmap by process and week', () => {
  const weekRows = [
    { ...sqlRows[0], id: 11, created_at: wall('2026-12-07T08:00:00') }, // Compras, Sem 50, overdue
    { ...sqlRows[1], id: 12, created_at: wall('2026-11-30T09:00:00') }, // Compras, Sem 49
    { ...sqlRows[2], id: 13, created_at: wall('2026-11-23T09:00:00') }, // Pagos, Sem 48
    { ...sqlRows[3], id: 14, created_at: wall('2026-12-08T09:00:00') }, // Pagos, Sem 50
    { ...sqlRows[4], id: 15, created_at: wall('2025-12-29T09:00:00') }, // Pagos, Sem 1 of 2026
  ];
  const heatPage = parsePageDefinition(
    [
      'root = Stack([row, other])',
      'row = Stack([heat], "row")',
      'heat = SourceChart("my_requests", {role: "requester", groupBy: "process", series: "week", months: 12, limit: 15}, "heatmap", "Solicitudes por proceso y semana")',
      'other = SourceChart("my_requests", {groupBy: "process"}, "stackedH", "Por proceso")',
    ].join('\n')
  );
  if (!heatPage.ok) throw new Error(heatPage.reason);

  function heatDeps() {
    const d = deps(ALL_COLUMNS);
    d.rt.query = vi.fn(async () => weekRows) as SourceRuntime['query'];
    return d;
  }

  it('rows = groupBy, columns = weeks in chronological order; cell click filters both dimensions', async () => {
    vi.useFakeTimers({ now: NOW, toFake: ['Date'] });
    try {
      if (!heatPage.ok) return;
      const r = await resolveInteractive(viewer, heatPage.root, state(), heatDeps());
      const [heat, other] = r.blocks;
      expect(heat.leaf).toMatchObject({
        kind: 'chart',
        chartType: 'heatmap',
        labels: ['Sem 1 · 29 dic', 'Sem 48 · 23 nov', 'Sem 49 · 30 nov', 'Sem 50 · 7 dic'],
        series: [
          { name: 'Pagos', values: [1, 1, 0, 1] },
          { name: 'Compras', values: [0, 0, 1, 1] },
        ],
      });
      expect(heat.interaction).toMatchObject({
        mode: 'filter',
        dimension: 'process',
        keys: ['Pagos', 'Compras'],
        columns: { dimension: 'week', dimensionLabel: 'Semana', keys: ['Sem 1 · 29 dic', 'Sem 48 · 23 nov', 'Sem 49 · 30 nov', 'Sem 50 · 7 dic'] },
      });
      expect(other.leaf).toMatchObject({ kind: 'chart', chartType: 'stackedH' });
      const cross = await resolveInteractive(
        viewer,
        heatPage.root,
        state({
          crossFilters: [
            { dimension: 'process', value: 'Pagos', origin: 0 },
            { dimension: 'week', value: 'Sem 50 · 7 dic', origin: 0 },
          ],
        }),
        heatDeps()
      );
      expect(cross.blocks[1].leaf).toMatchObject({ labels: ['Pagos'], series: [{ values: [1] }] });
    } finally {
      vi.useRealTimers();
    }
  });

  it('the MCP mirror accepts the heatmap, stackedH and the week dimension', () => {
    expect(checkSourceParams('my_requests', { groupBy: 'process', series: 'week', sla: 'overdue', months: 3, limit: 15 }, 'chart')).toBeNull();
    const spec = 'root = Stack([h])\nh = SourceChart("my_requests", {role: "requester", groupBy: "process", series: "week", sla: "overdue", months: 3, limit: 15}, "heatmap", "Vencidas por proceso y semana")';
    expect(mcp.checkPageDefinition(spec, new Set(['my_requests']))).toMatchObject({ ok: true });
    expect(parsePageDefinition(spec).ok).toBe(true);
  });
});
