import { describe, expect, it, vi } from 'vitest';
import { buildColumnsQuery, buildFactsQuery, CatalogSqlError, quoteColumn, quoteObject, rowRuleConditions } from '../sql-builder';
import { checkSourceConfig } from '../validate';
import { buildCatalogSource, buildModel } from '../source-factory';
import { baseCatalogEntry, canViewSensitive, entriesForViewer } from '../entry';
import { activeCatalogSource, catalogStamp, installCatalogSources, invalidateCatalogSources, layeredRegistry } from '../registry-layer';
import { connectionKeysFromEnv } from '../connection-keys';
import type { CatalogEntry, AccessRule, UserFacts, Viewer } from '../../my-dashboards/types';
import type { SourceDefinition } from '../../my-dashboards/sources/registry';
import { field, requestsConfig, VIEW_COLUMNS } from './fixtures';

const KNOWN = new Set(VIEW_COLUMNS);
const ana = { userId: 'u-ana', companyIds: [8, 3], departmentIds: [5] };
const viewer: Viewer = { userId: 'u-ana', email: 'ana@gsslatam.com', role: 'user', companyIds: [8, 3] };

function entry(over: Partial<CatalogEntry> = {}): CatalogEntry {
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
    ...over,
  };
}

describe('SQL builder: identifiers only from the catalog + sys.columns', () => {
  it('quotes only plain identifiers that the view has', () => {
    expect(quoteColumn('created_at', KNOWN)).toBe('[created_at]');
    expect(() => quoteColumn('not_in_view', KNOWN)).toThrow(CatalogSqlError);
    for (const evil of ['created_at]; DROP TABLE x;--', 'a b', '[x]', "x'--", 'x.y', '', '1abc']) {
      expect(() => quoteColumn(evil, new Set([...KNOWN, evil.toLowerCase()]))).toThrow(CatalogSqlError);
    }
    expect(quoteObject('dbo.vw_dashboard_my_requests')).toBe('[dbo].[vw_dashboard_my_requests]');
    for (const evil of ['dbo.vw;DROP', 'vw', 'dbo.vw]--', 'a.b.c', 'dbo.[vw]']) expect(() => quoteObject(evil)).toThrow(CatalogSqlError);
  });

  it('values are always parameters (viewer id, companies, dates, fixed values)', () => {
    const evilId = "x' OR 1=1 --";
    const q = buildFactsQuery(requestsConfig(), KNOWN, { ...ana, userId: evilId }, { columns: ['request_id', 'subject'], window: { from: '2026-01-01', to: '2026-12-10' }, cap: 100 });
    expect(q.text).not.toContain(evilId);
    expect(q.text).not.toContain('2026-01-01');
    expect(q.inputs).toContainEqual({ name: 'viewer_id', type: 'nvarchar', value: evilId });
    expect(q.inputs).toContainEqual({ name: 'from_date', type: 'date', value: '2026-01-01' });
    expect(q.text).toContain('[id_company] IN (@r0_c0, @r0_c1)');
    expect(q.text).toContain('[is_open] IN (@r1_f0)');
    expect(q.text).toContain("([requester_id] = @viewer_id OR CHARINDEX(N';' + @viewer_id + N';', [responsible_ids]) > 0)");
    expect(q.text).toContain('SELECT TOP (101) [request_id], [subject]');
    expect(q.text).toContain('FROM [dbo].[vw_dashboard_my_requests]');
    expect(q.text).toMatch(/READ UNCOMMITTED/);
    expect(q.text).not.toMatch(/\b(INSERT|UPDATE|DELETE|EXEC|DROP)\b/i);
  });

  it('rejects a requested column the view does not have and invalid windows', () => {
    expect(() => buildFactsQuery(requestsConfig(), KNOWN, ana, { columns: ['salary'], window: null, cap: 10 })).toThrow(CatalogSqlError);
    expect(() => buildFactsQuery(requestsConfig(), KNOWN, ana, { columns: ['subject'], window: { from: "2026-01-01'", to: '2026-02-01' }, cap: 10 })).toThrow(CatalogSqlError);
  });

  it('row rules: role picks one user rule; unknown role fails; fail closed without rules or companies', () => {
    const rules = requestsConfig().rules;
    expect(rowRuleConditions(rules, KNOWN, ana, 'requester').sql).toContain('[requester_id] = @viewer_id');
    expect(rowRuleConditions(rules, KNOWN, ana, 'requester').sql).not.toContain('responsible_ids');
    expect(() => rowRuleConditions(rules, KNOWN, ana, 'admin')).toThrow(CatalogSqlError);
    expect(rowRuleConditions([], KNOWN, ana).sql).toBe('1 = 0');
    expect(rowRuleConditions([{ id: 1, type: 'all', key: null, columnName: null, mapping: {} }], KNOWN, ana).sql).toBe('1 = 1');
    expect(rowRuleConditions(rules, KNOWN, { ...ana, companyIds: [] }).sql).toContain('1 = 0');
    // company mapping intersects with the viewer companies (never widens)
    const onlyOlp = [{ id: 1, type: 'company' as const, key: null, columnName: 'id_company', mapping: { companies: [3, 99] } }];
    const built = rowRuleConditions(onlyOlp, KNOWN, ana);
    expect(built.sql).toBe('[id_company] IN (@r0_c0)');
    expect(built.inputs).toContainEqual({ name: 'r0_c0', type: 'int', value: 3 });
    expect(rowRuleConditions([{ id: 1, type: 'department', key: null, columnName: 'id_process_category', mapping: {} }], KNOWN, { ...ana, departmentIds: [] }).sql).toBe('1 = 0');
  });

  it('introspection query is parameterized', () => {
    const q = buildColumnsQuery('dbo.vw_dashboard_my_requests');
    expect(q.text).toContain('s.name = @schema_name AND o.name = @object_name');
    expect(q.inputs.map((i) => i.value)).toEqual(['dbo', 'vw_dashboard_my_requests']);
  });
});

describe('config validation against the real view columns', () => {
  it('a valid config has no errors', () => {
    const r = checkSourceConfig(requestsConfig(), VIEW_COLUMNS);
    expect(r.errors).toEqual([]);
    expect(r.warnings).toEqual([]);
  });

  it('drops fields whose column is missing; a missing rule or date column disables the source', () => {
    const cfg = requestsConfig({ fields: [...requestsConfig().fields, field({ key: 'ghost', columnName: 'ghost_col' })] });
    const r = checkSourceConfig(cfg, VIEW_COLUMNS);
    expect(r.warnings.join()).toMatch(/ghost_col/);
    expect(r.config.fields.some((f) => f.key === 'ghost')).toBe(false);
    expect(checkSourceConfig(requestsConfig(), VIEW_COLUMNS.filter((c) => c !== 'responsible_ids')).errors.join()).toMatch(/responsible_ids/);
    expect(checkSourceConfig(requestsConfig(), VIEW_COLUMNS.filter((c) => c !== 'created_at')).errors.join()).toMatch(/fecha/);
    expect(checkSourceConfig(requestsConfig({ rules: [] }), VIEW_COLUMNS).errors.join()).toMatch(/sin reglas/);
    expect(checkSourceConfig(requestsConfig(), []).errors.join()).toMatch(/no existe/);
  });

  it('derivations need their input columns and an approved key', () => {
    expect(checkSourceConfig(requestsConfig(), VIEW_COLUMNS.filter((c) => c !== 'sla_pauses')).warnings.join()).toMatch(/sla_status/);
    const bad = requestsConfig({ fields: [field({ key: 'x', columnName: null, derivation: 'run_sql' })] });
    expect(checkSourceConfig(bad, VIEW_COLUMNS).warnings.join()).toMatch(/no aprobado/);
  });

  it('reserved and malformed keys are rejected', () => {
    const cfg = requestsConfig({ fields: [field({ key: 'month', columnName: 'company' }), field({ key: 'Bad-Key', columnName: 'company' })] });
    const w = checkSourceConfig(cfg, VIEW_COLUMNS).warnings.join();
    expect(w).toMatch(/reservada/);
    expect(w).toMatch(/inválida/);
  });
});

describe('source factory: model, sensitivity and row data', () => {
  const rows = [
    { request_id: 10, subject: 'A', process: 'Compras', company: 'GSS', status: 'Abierto', request_label: '#10 A', requester: 'Ana', created_at: new Date('2026-12-09T08:00:00Z'), age_days: 1, status_req: 1, sla_value: 1, sla_unit: 'business_hours', sla_warn_pct: null, sla_pauses: null },
    { request_id: 11, subject: 'B', process: 'Pagos', company: 'GSS', status: 'Abierto', request_label: '#11 B', requester: 'Luis', created_at: new Date('2026-11-02T08:00:00Z'), age_days: 38, status_req: 1, sla_value: null, sla_unit: null, sla_warn_pct: null, sla_pauses: null },
  ];
  function make() {
    const exec = vi.fn(async () => rows);
    const built = buildCatalogSource(checkSourceConfig(requestsConfig(), VIEW_COLUMNS).config, KNOWN, { exec, departmentsOf: async () => [], now: () => new Date('2026-12-09T15:00:00Z') });
    return { built, exec };
  }

  it('model: blocked never appears; month/date come from the date column; hierarchies from levels', () => {
    const model = buildModel(requestsConfig());
    expect(model.dimensions.map((d) => d.key)).not.toContain('internal_note');
    expect(model.dimensions.map((d) => d.key)).toEqual(expect.arrayContaining(['process', 'sla_status', 'month', 'date', 'requester']));
    expect(model.hierarchies).toEqual([
      { key: 'process', label: 'Empresa › Proceso › Estado › Solicitud', levels: ['company', 'process', 'status', 'request'] },
      { key: 'sla', label: 'ANS › Proceso › Solicitud', levels: ['sla_status', 'process', 'request'] },
    ]);
    expect(model.dimensions.find((d) => d.key === 'sla_status')?.order?.[0]).toBe('Vencida');
    expect(model.measures.find((m) => m.key === 'requests')).toMatchObject({ aggregations: ['count'], format: 'count' });
  });

  it('without a sensitive grant the SELECT never reads the sensitive column; with it, it does', async () => {
    const { built, exec } = make();
    const base = baseCatalogEntry(entry(), built);
    expect(base.allowedColumns).not.toContain('requester');
    expect(base.allowedColumns).not.toContain('internal_note');
    await built.definition.loadFacts!(viewer, { window: { from: '2026-06-01', to: '2026-12-09' }, lines: false }, base, undefined as never);
    const text = (exec.mock.calls[0] as unknown as [string, { text: string }])[1].text;
    expect(text).not.toContain('[requester]');
    expect(text).not.toContain('[consecutive]');
    expect(text).toContain('[sla_pauses]');
    const granted = { ...base, allowedColumns: [...base.allowedColumns, ...built.sensitiveKeys] };
    const set = await built.definition.loadFacts!(viewer, { window: { from: '2026-06-01', to: '2026-12-09' }, lines: false }, granted, undefined as never);
    expect((exec.mock.calls[1] as unknown as [string, { text: string }])[1].text).toContain('[requester]');
    expect(set.facts[0]).toMatchObject({ requester: 'Ana', sla_status: 'Vencida', month: '2026-12', date: '2026-12-09', requests: 10 });
    expect(set.facts[1]).toMatchObject({ sla_status: 'Sin ANS', days_to_due: null });
  });

  it('never reads further back than max_lookback_months', async () => {
    const { built, exec } = make();
    await built.definition.loadFacts!(viewer, { window: { from: '2020-01-01', to: '2026-12-09' }, lines: false }, baseCatalogEntry(entry(), built), undefined as never);
    const q = (exec.mock.calls[0] as unknown as [string, { inputs: Array<{ name: string; value: unknown }> }])[1];
    expect(q.inputs.find((i) => i.name === 'from_date')?.value).toBe('2025-01-01');
  });

  it('static views: list (list fields), by_<dimension> (counts) and params from the catalog', async () => {
    const { built } = make();
    const e = baseCatalogEntry(entry(), built);
    const list = await built.definition.run(viewer, { view: 'list' }, e, undefined as never);
    expect(list.columns.map((c) => c.key)).toEqual(['id', 'subject', 'process', 'company', 'status', 'created_at', 'age_days']);
    expect(list.summary).toEqual({ label: 'Solicitudes abiertas', value: 2, format: 'count' });
    const byProcess = await built.definition.run(viewer, { view: 'by_process', role: 'requester' }, e, undefined as never);
    expect(byProcess.rows).toEqual([
      { group: 'Compras', count: 1 },
      { group: 'Pagos', count: 1 },
    ]);
    const schema = built.definition.paramsSchema;
    expect(schema.safeParse({ view: 'by_process', role: 'responsible' }).success).toBe(true);
    expect(schema.safeParse({ view: 'by_internal_note' }).success).toBe(false);
    expect(schema.safeParse({ groupBy: 'internal_note' }).success).toBe(false);
    expect(schema.safeParse({ userId: 'u-x' }).success).toBe(false);
    expect(schema.safeParse({ role: 'admin' }).success).toBe(false);
    expect(schema.safeParse({ months: 25 }).success).toBe(false);
    expect(schema.safeParse({ sla: 'overdue,due_soon' }).success).toBe(true);
    expect(schema.safeParse({ sla: "overdue' OR 1=1" }).success).toBe(false);
    expect(built.definition.blockFilters!({ sla: 'overdue' })).toEqual([{ dimension: 'sla_status', values: ['Vencida'] }]);
    expect(built.definition.isModelBlock!({ view: 'list' }, 'table')).toBe(false);
    expect(built.definition.isModelBlock!({ groupBy: 'process' }, 'chart')).toBe(true);
  });
});

describe('sensitive grants (data_source_access.can_view_sensitive)', () => {
  const facts: UserFacts = { userId: 'u-ana', role: 'user', companyIds: [8], departmentIds: [5], subprocesses: [] };
  const open: AccessRule = { sourceId: 1, companyId: null, departmentId: null, subprocessId: null, userRole: null, userId: null };
  it('only a matching rule with the flag adds the sensitive fields', () => {
    const built = buildCatalogSource(requestsConfig(), KNOWN, { exec: async () => [], departmentsOf: async () => [] });
    const catalog = new Map([['my_requests', baseCatalogEntry(entry(), built)]]);
    const sources = new Map([['my_requests', built]]);
    expect(canViewSensitive(1, [open], facts)).toBe(false);
    expect(entriesForViewer(catalog, sources, [open], facts).get('my_requests')!.allowedColumns).not.toContain('requester');
    const other: AccessRule = { ...open, userId: 'u-luis', canViewSensitive: true };
    expect(entriesForViewer(catalog, sources, [open, other], facts).get('my_requests')!.allowedColumns).not.toContain('requester');
    const mine: AccessRule = { ...open, departmentId: 5, canViewSensitive: true };
    expect(entriesForViewer(catalog, sources, [open, mine], facts).get('my_requests')!.allowedColumns).toContain('requester');
  });
});

describe('registry layer and cache invalidation', () => {
  const code: SourceDefinition = { key: 'my_requests', paramsSchema: {} as never, paramsHelp: 'code', views: ['table'], run: async () => ({}) as never };
  it('catalog serves new keys; a colliding key only with override_code', () => {
    const codeMap = new Map([['my_requests', code]]);
    const reg = layeredRegistry(codeMap);
    const withOverride = buildCatalogSource(requestsConfig({ overrideCode: true }), KNOWN, { exec: async () => [], departmentsOf: async () => [] });
    const other = buildCatalogSource(requestsConfig({ key: 'requests_history', overrideCode: false }), KNOWN, { exec: async () => [], departmentsOf: async () => [] });
    installCatalogSources('s1', new Map([['requests_history', other]]));
    expect(reg.get('requests_history')).toBe(other.definition);
    expect(reg.get('my_requests')).toBe(code);
    expect([...reg.keys()].sort()).toEqual(['my_requests', 'requests_history']);
    const noOverride = buildCatalogSource(requestsConfig({ overrideCode: false }), KNOWN, { exec: async () => [], departmentsOf: async () => [] });
    installCatalogSources('s2', new Map([['my_requests', noOverride]]));
    expect(reg.get('my_requests')).toBe(code);
    installCatalogSources('s3', new Map([['my_requests', withOverride]]));
    expect(reg.get('my_requests')).toBe(withOverride.definition);
    const inactive = buildCatalogSource(requestsConfig({ active: false }), KNOWN, { exec: async () => [], departmentsOf: async () => [] });
    installCatalogSources('s4', new Map([['my_requests', inactive]]));
    expect(activeCatalogSource('my_requests', true)).toBeUndefined();
    expect(reg.get('my_requests')).toBe(code);
  });

  it('invalidate forces the next load to rebuild (stamp cleared), keeping the last sources meanwhile', () => {
    const built = buildCatalogSource(requestsConfig({ key: 'requests_history', overrideCode: false }), KNOWN, { exec: async () => [], departmentsOf: async () => [] });
    installCatalogSources('stamp-9', new Map([['requests_history', built]]));
    expect(catalogStamp()).toBe('stamp-9');
    invalidateCatalogSources();
    expect(catalogStamp()).toBeNull();
    expect(activeCatalogSource('requests_history', false)).toBe(built);
    installCatalogSources(null, new Map());
  });
});

describe('connections allowlist', () => {
  it('kronos always; SAP views only when the environment defines them', () => {
    expect(connectionKeysFromEnv({})).toEqual(['kronos']);
    expect(connectionKeysFromEnv({ DATA_CATALOG_SQL_SAP_VIEWS_OLP: 'sqlserver://x', DATA_CATALOG_SQL_SAP_VIEWS_RYAN: '', DATABASE_URL: 'x', DATA_CATALOG_SQL_OTHER: 'y' })).toEqual(['kronos', 'sap_views_olp']);
  });
});
