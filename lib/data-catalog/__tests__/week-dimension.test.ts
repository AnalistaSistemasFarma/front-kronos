import { afterAll, describe, expect, it, vi } from 'vitest';
import * as mcp from '../../../mcp/src/tools/dataCatalogPolicy';
import * as mcpPages from '../../../mcp/src/tools/dashboardsPolicy';
import { buildCatalogSource, buildModel } from '../source-factory';
import { baseCatalogEntry } from '../entry';
import { installCatalogSources } from '../registry-layer';
import { formatHierarchies } from '../db-format';
import { allowedSourceKeys } from '../../my-dashboards/access-rules';
import { parsePageDefinition, validatePageDefinition } from '../../my-dashboards/definition';
import { EMPTY_STATE, resolveInteractive, type InteractiveDeps } from '../../my-dashboards/interactive';
import { MY_REQUESTS_MODEL, myRequestsParams } from '../../my-dashboards/sources/my-requests';
import { checkPageFilter, checkSourceParams, type SourceRuntime } from '../../my-dashboards/sources/registry';
import type { AccessRule, CatalogEntry, Viewer } from '../../my-dashboards/types';
import type { CatalogSourceConfig } from '../types';
import { requestsConfig, VIEW_COLUMNS } from './fixtures';

/**
 * Week dimension of catalog sources (regression of #1380 + #1383): every catalog source with a
 * date column derives `week` (ISO week, Monday start, "Sem 49 · 30 nov") like month / year /
 * month_of_year, so my_requests served by the catalog keeps the weekly heatmaps of page 1.
 */

const GSS = 8;
const viewer: Viewer = { userId: 'u-ana', email: 'ana@gsslatam.com', role: 'user', companyIds: [GSS] };
const wall = (s: string) => new Date(`${s}Z`);
const NOW = new Date('2026-12-09T15:00:00Z');

const row = (id: number, process: string, createdAt: string) => ({
  request_id: id,
  subject: `S${id}`,
  process,
  company: 'GSS',
  status: 'Abierto',
  request_label: `#${id} S${id}`,
  created_at: wall(createdAt),
  age_days: 1,
  status_req: 1,
  sla_value: null,
  sla_unit: null,
  sla_warn_pct: null,
  sla_pauses: null,
});

// Two ISO weeks 49 (2025 and 2026) and a week 1 whose Monday is in the previous year.
const ROWS = [
  row(1, 'Compras', '2026-12-07T08:00:00'), // Sem 50 · 7 dic (2026)
  row(2, 'Compras', '2026-11-30T09:00:00'), // Sem 49 · 30 nov (2026)
  row(3, 'Pagos', '2025-12-01T09:00:00'), // Sem 49 · 1 dic (2025)
  row(4, 'Pagos', '2025-12-29T09:00:00'), // Sem 1 · 29 dic (week 1 of 2026)
  row(5, 'Pagos', '2026-12-08T09:00:00'), // Sem 50 · 7 dic (2026)
];
const CHRONO = ['Sem 49 · 1 dic', 'Sem 1 · 29 dic', 'Sem 49 · 30 nov', 'Sem 50 · 7 dic'];

function entry(): CatalogEntry {
  return {
    id: 1,
    key: 'my_requests',
    label: 'Mis solicitudes',
    description: null,
    ownerArea: 'Tecnología',
    companyScope: 'viewer',
    companyId: null,
    allowedColumns: [],
    excludedColumns: [],
    rowFilter: 'catalog',
    maxRows: 200,
    active: true,
  };
}

const config = requestsConfig({ overrideCode: true });
const exec = vi.fn(async () => ROWS);
const built = buildCatalogSource(config, new Set(VIEW_COLUMNS), { exec, departmentsOf: async () => [], now: () => NOW });
installCatalogSources('week-test', new Map([['my_requests', built]]));
afterAll(() => installCatalogSources(null, new Map()));

/** The catalog rows the MCP reads for the same config. */
function policyOf(c: CatalogSourceConfig) {
  const fields: mcp.CatalogFieldRow[] = [...c.fields]
    .sort((a, b) => a.sortOrder - b.sortOrder)
    .map((f) => ({
      id_data_source: c.sourceId,
      field_key: f.key,
      label: f.label,
      kind: f.kind,
      data_type: f.dataType,
      allowed_aggs: f.allowedAggs.join(',') || null,
      default_agg: f.defaultAgg,
      sensitivity: f.sensitivity,
      is_filterable: f.filterable,
      is_groupable: f.groupable,
      is_list: f.list,
      hierarchies: formatHierarchies(f.hierarchies),
      derivation: f.derivation,
      format: f.format,
      sort_order: f.sortOrder,
    }));
  return mcp.buildCatalogPolicy(
    { id_data_source: c.sourceId, source_key: c.key, max_rows: c.maxRows, max_lookback_months: c.maxLookbackMonths, date_column: c.dateColumn, override_code: c.overrideCode },
    fields,
    c.rules.map((r) => ({ id_data_source: c.sourceId, rule_type: r.type, rule_key: r.key })),
    true
  );
}

describe('catalog sources derive week from the date column', () => {
  it('the model declares week (kind week) next to month/year/month_of_year; none without a date column', () => {
    const model = buildModel(config);
    expect(model.dimensions.find((d) => d.key === 'week')).toEqual({ key: 'week', label: 'Semana', filterable: true, groupable: true, kind: 'week' });
    expect(model.dimensions.map((d) => d.key)).toEqual(expect.arrayContaining(['month', 'week', 'date', 'year', 'month_of_year']));
    expect(buildModel(requestsConfig({ dateColumn: null })).dimensions.map((d) => d.key)).not.toContain('week');
    expect(baseCatalogEntry(entry(), built).allowedColumns).toContain('week');
  });

  it('nothing the code model of my_requests declared is lost in the catalog model', () => {
    const model = buildModel(config);
    for (const d of MY_REQUESTS_MODEL.dimensions) {
      expect(model.dimensions.find((x) => x.key === d.key), d.key).toMatchObject({ kind: d.kind, filterable: d.filterable, groupable: d.groupable });
    }
    for (const m of MY_REQUESTS_MODEL.measures) {
      expect(model.measures.find((x) => x.key === m.key)?.aggregations, m.key).toEqual(expect.arrayContaining([...m.aggregations]));
    }
    expect(model.hierarchies.map((h) => [h.key, h.levels])).toEqual(MY_REQUESTS_MODEL.hierarchies.map((h) => [h.key, h.levels]));
  });

  it('catalog source params accept week, like the code source did (app and MCP)', () => {
    const policy = policyOf(config);
    const cases: Array<Record<string, unknown>> = [
      { groupBy: 'process', series: 'week', sla: 'overdue', months: 3, limit: 15 },
      { groupBy: 'week' },
      { view: 'by_week' },
      { rows: 'process', columns: 'week', values: 'requests' },
    ];
    for (const params of cases) {
      expect(myRequestsParams.safeParse(params).success || params.view === 'by_week', JSON.stringify(params)).toBe(true);
      expect(built.definition.paramsSchema.safeParse(params).success, JSON.stringify(params)).toBe(true);
      expect(policy.schema.safeParse(params).success, JSON.stringify(params)).toBe(true);
    }
    expect(checkSourceParams('my_requests', { groupBy: 'process', series: 'week', months: 3 }, 'chart')).toBeNull();
    expect(checkPageFilter({ filter: 'values', dimension: 'week' }, ['my_requests'])).toBeNull();
    expect(policy.model.filterable).toContain('week');
    expect(policy.model.groupable).toEqual(buildModel(config).dimensions.filter((d) => d.groupable).map((d) => d.key));
    // A field can never take the derived key.
    expect(policy.schema.safeParse({ groupBy: 'weekday' }).success).toBe(false);
  });

  it('a page with the weekly heatmaps validates in the app and in the MCP (dashboard_save)', () => {
    const policy = policyOf(config);
    const spec = [
      'root = Stack([f, a, b])',
      'f = Slicer("week", "Semana")',
      'a = SourceChart("my_requests", {role: "requester", groupBy: "process", series: "week", sla: "overdue", months: 3, limit: 15}, "heatmap", "Vencidas por proceso y semana")',
      'b = SourceChart("my_requests", {role: "requester", groupBy: "process", series: "week", months: 3, limit: 15}, "heatmap", "Solicitudes por proceso y semana")',
    ].join('\n');
    const allowed = new Set(['my_requests']);
    expect(validatePageDefinition(spec, { allowedSourceKeys: allowed, checkParams: checkSourceParams, checkFilter: checkPageFilter }).ok).toBe(true);
    expect(mcpPages.checkPageDefinition(spec, allowed, { params: { my_requests: policy.schema }, models: { my_requests: policy.model } })).toMatchObject({ ok: true });
  });

  it('facts carry the week label of the date column', async () => {
    const set = await built.definition.loadFacts!(viewer, { window: { from: '2025-01-01', to: '2026-12-09' }, lines: false }, baseCatalogEntry(entry(), built), undefined as never);
    expect(set.facts.map((f) => f.week)).toEqual(['Sem 50 · 7 dic', 'Sem 49 · 30 nov', 'Sem 49 · 1 dic', 'Sem 1 · 29 dic', 'Sem 50 · 7 dic']);
  });

  it('static view by_week counts in chronological order across years', async () => {
    const ds = await built.definition.run(viewer, { view: 'by_week', months: 24 }, baseCatalogEntry(entry(), built), undefined as never);
    expect(ds.rows).toEqual([
      { group: 'Sem 49 · 1 dic', count: 1 },
      { group: 'Sem 1 · 29 dic', count: 1 },
      { group: 'Sem 49 · 30 nov', count: 1 },
      { group: 'Sem 50 · 7 dic', count: 2 },
    ]);
  });

  it('heatmap with series week: rows = process, columns = weeks in chronological order across years', async () => {
    const page = parsePageDefinition(
      'root = Stack([h])\nh = SourceChart("my_requests", {groupBy: "process", series: "week", months: 24, limit: 15}, "heatmap", "Solicitudes por proceso y semana")'
    );
    if (!page.ok) throw new Error(page.reason);
    const rules: AccessRule[] = [{ sourceId: 1, companyId: null, departmentId: null, subprocessId: null, userRole: null, userId: null }];
    const catalog = new Map([['my_requests', baseCatalogEntry(entry(), built)]]);
    const rt: SourceRuntime = { query: vi.fn(async () => []), sapGetAll: vi.fn(async () => []) as SourceRuntime['sapGetAll'], sapEnabled: true };
    const deps: InteractiveDeps = {
      catalog,
      allowedKeys: allowedSourceKeys([...catalog.values()], rules, { userId: viewer.userId, role: viewer.role, companyIds: viewer.companyIds, departmentIds: [], subprocesses: [] }),
      runtime: rt,
      log: async () => undefined,
      pageId: 1,
      today: new Date('2026-12-10T12:00:00Z'),
    };
    vi.useFakeTimers({ now: NOW, toFake: ['Date'] });
    try {
      const r = await resolveInteractive(viewer, page.root, EMPTY_STATE, deps);
      expect(r.blocks[0].leaf).toMatchObject({ kind: 'chart', chartType: 'heatmap', labels: CHRONO });
      const leaf = r.blocks[0].leaf as unknown as { series: Array<{ name: string; values: number[] }> };
      expect([...leaf.series].sort((a, b) => a.name.localeCompare(b.name))).toEqual([
        // A week without rows has no average: missing, never 0 days.
        { name: 'Compras', values: [Number.NaN, Number.NaN, 1, 1] },
        { name: 'Pagos', values: [1, 1, Number.NaN, 1] },
      ]);
      expect(r.blocks[0].interaction).toMatchObject({ columns: { dimension: 'week', dimensionLabel: 'Semana', keys: CHRONO } });
    } finally {
      vi.useRealTimers();
    }
  });
});
