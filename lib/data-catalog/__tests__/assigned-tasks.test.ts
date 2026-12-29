/**
 * Catalog source assigned_tasks (prisma/manual/2026-12-23-data-catalog-assigned-tasks-*.sql): one source
 * where a person reads only the own tasks and an administrator reads all of them, with two OR-ed user rules.
 */
import { describe, expect, it, vi } from 'vitest';
import { allowedSourceKeys } from '../../my-dashboards/access-rules';
import { parsePageDefinition } from '../../my-dashboards/definition';
import { EMPTY_STATE, resolveInteractive, type DashboardState, type InteractiveDeps } from '../../my-dashboards/interactive';
import { SOURCE_REGISTRY, type SourceRuntime } from '../../my-dashboards/sources/registry';
import type { AccessRule, CatalogEntry, Viewer } from '../../my-dashboards/types';
import { baseCatalogEntry } from '../entry';
import { installCatalogSources } from '../registry-layer';
import { buildCatalogSource } from '../source-factory';
import type { CatalogSqlQuery } from '../sql-builder';
import type { CatalogSourceConfig } from '../types';
import { checkSourceConfig } from '../validate';
import { field, requestsConfig } from './fixtures';

const COLUMNS = ['task_id', 'request_id', 'company', 'process', 'task', 'assignee', 'assignee_id', 'administrator_ids', 'assigned_at', 'is_open', 'open_days', 'resolution_days'];
const count = { kind: 'measure', dataType: 'number', allowedAggs: ['count'], defaultAgg: 'count', filterable: false, groupable: false, list: false, format: 'count' } as const;
const days = { kind: 'measure', dataType: 'number', allowedAggs: ['avg', 'median', 'min', 'max', 'count'], defaultAgg: 'avg', filterable: false, groupable: false, format: 'number' } as const;

const config: CatalogSourceConfig = requestsConfig({
  sourceId: 28,
  key: 'assigned_tasks',
  label: 'Tareas asignadas',
  object: 'dbo.vw_dashboard_assigned_tasks',
  dateColumn: 'assigned_at',
  overrideCode: false,
  fields: [
    field({ key: 'process', hierarchies: [{ key: 'assignee', level: 2 }] }),
    field({ key: 'assignee', label: 'Asignado a', hierarchies: [{ key: 'assignee', level: 1 }] }),
    field({ key: 'tasks', columnName: 'task_id', ...count, allowedAggs: ['count'] }),
    field({ key: 'requests', columnName: 'request_id', ...count, allowedAggs: ['count'] }),
    field({ key: 'open_days', ...days, allowedAggs: [...days.allowedAggs] }),
    field({ key: 'resolution_days', ...days, allowedAggs: [...days.allowedAggs] }),
  ],
  rules: [
    { id: 1, type: 'user_column', key: 'assignee', columnName: 'assignee_id', mapping: {} },
    { id: 2, type: 'user_column', key: 'administrator', columnName: 'administrator_ids', mapping: { list: true } },
  ],
});

const ADMINS = ';admin-1;admin-2;';
const row = (task_id: number, request_id: number, who: string | null, process: string, resolution_days: number | null) => ({
  task_id, request_id, process, assignee: who ? `Name ${who}` : 'Sin asignar', assignee_id: who, administrator_ids: ADMINS,
  assigned_at: new Date('2026-12-01T10:00:00Z'), open_days: resolution_days === null ? 3 : null, resolution_days,
});
const ROWS = [row(1, 10, 'user-1', 'Compras', 2), row(2, 10, 'user-1', 'Pagos', null), row(3, 11, 'user-2', 'Compras', 8), row(4, 12, null, 'Compras', 1)];

/** Runs the generated WHERE the way SQL Server would (only the two user rules of this source). */
const exec = vi.fn(async (_connection: string, q: CatalogSqlQuery) => {
  const viewer = String(q.inputs.find((i) => i.name === 'viewer_id')?.value);
  const own = q.text.includes('[assignee_id] = @viewer_id');
  const admin = q.text.includes("CHARINDEX(N';' + @viewer_id + N';', [administrator_ids]) > 0");
  return ROWS.filter((r) => (own && r.assignee_id === viewer) || (admin && r.administrator_ids.includes(`;${viewer};`)));
});

const built = buildCatalogSource(config, new Set(COLUMNS), { exec, departmentsOf: async () => [] });
const rules: AccessRule[] = [{ sourceId: 28, companyId: null, departmentId: null, subprocessId: null, userRole: null, userId: null }];
const entry: CatalogEntry = { id: 28, key: 'assigned_tasks', label: 'Tareas asignadas', description: '', ownerArea: '', companyScope: 'viewer', companyId: null, allowedColumns: [], excludedColumns: [], rowFilter: 'catalog', maxRows: 200, active: true };
const person = (userId: string, role = 'user'): Viewer => ({ userId, email: `${userId}@example.com`, role, companyIds: [1] });

const PAGE = `root = Stack([f, a, b, c, d, e, g])
f = Slicer("assignee", "Asignado a")
a = SourceStat("assigned_tasks", {measure: "tasks"}, "Tareas")
b = SourceStat("assigned_tasks", {measure: "requests"}, "Solicitudes")
c = SourceChart("assigned_tasks", {drill: "assignee"}, "bar", "Personas")
d = PivotTable("assigned_tasks", {rows: "assignee", columns: "process", values: "tasks", agg: "count"}, "Matriz")
e = SourceStat("assigned_tasks", {measure: "tasks", role: "administrator"}, "Todas")
g = SourceChart("assigned_tasks", {groupBy: "process", measure: "resolution_days"}, "bar", "Días")`;

async function open(viewer: Viewer, state: Partial<DashboardState> = {}, mode: 'view' | 'export' = 'view') {
  installCatalogSources('test', new Map([['assigned_tasks', built]]));
  const page = parsePageDefinition(PAGE);
  if (!page.ok) throw new Error(page.reason);
  const catalog = new Map([['assigned_tasks', baseCatalogEntry(entry, built)]]);
  const deps: InteractiveDeps = {
    catalog,
    allowedKeys: allowedSourceKeys([...catalog.values()], rules, { userId: viewer.userId, role: viewer.role, companyIds: viewer.companyIds, departmentIds: [], subprocesses: [] }),
    runtime: { query: vi.fn(async () => []), sapGetAll: vi.fn(async () => []) as SourceRuntime['sapGetAll'], sapEnabled: true },
    log: async () => undefined,
    pageId: 1,
    mode,
    today: new Date('2026-12-10T12:00:00Z'),
  };
  return resolveInteractive(viewer, page.root, { ...EMPTY_STATE, ...state }, deps);
}
const stat = (r: Awaited<ReturnType<typeof open>>, id: number) => (r.blocks[id].leaf as { value?: string }).value;

describe('assigned_tasks: own rows for a person, every row for an administrator', () => {
  it('is a valid configuration and is served', () => {
    expect(checkSourceConfig(config, COLUMNS).errors).toEqual([]);
    installCatalogSources('test', new Map([['assigned_tasks', built]]));
    expect(SOURCE_REGISTRY.has('assigned_tasks')).toBe(true);
  });

  it('a person sees only the own tasks; asking for the administrator rule gives nothing', async () => {
    const r = await open(person('user-1'));
    expect([stat(r, 0), stat(r, 1), stat(r, 4)]).toEqual(['2', '1', '0']);
    expect(r.slicers[0].values).toEqual(['Name user-1']);
    expect(JSON.stringify(r)).not.toContain('user-2');
  });

  it('filters, cross-filters, drill, pivot and export never reach the tasks of another person', async () => {
    const other = { dimension: 'assignee', values: ['Name user-2'] };
    for (const state of [
      { filters: [other] },
      { crossFilters: [{ dimension: 'assignee', value: 'Name user-2', origin: 3 }] },
      { drill: { '2': ['Name user-2'] } },
      { pivots: { '3': { rows: 'assignee', columns: 'process', values: 'requests', agg: 'count' as const } } },
    ]) {
      for (const mode of ['view', 'export'] as const) {
        const r = await open(person('user-1'), state, mode);
        expect(JSON.stringify([r.slicers, r.blocks.map((b) => [b.leaf, b.pivot?.rows, b.export?.rows])])).not.toContain('Name user-2');
      }
    }
  });

  it('an administrator sees every task and may filter by person', async () => {
    expect(stat(await open(person('admin-1', 'admin')), 0)).toBe('4');
    expect(stat(await open(person('admin-1', 'admin'), { filters: [{ dimension: 'assignee', values: ['Name user-2'] }] }), 0)).toBe('1');
  });

  it('a group without resolved tasks has no average instead of 0 days', async () => {
    const r = await open(person('user-1'));
    expect(r.blocks[5].leaf).toMatchObject({ labels: ['Compras'], series: [{ values: [2] }] });
  });
});
