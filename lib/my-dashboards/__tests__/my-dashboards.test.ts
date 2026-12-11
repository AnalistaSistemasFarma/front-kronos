import { describe, expect, it, vi } from 'vitest';
import { allowedSourceKeys, isSourceAllowed, ruleMatches } from '../access-rules';
import { projectDataset } from '../columns';
import { buildPagePrompt, parsePageDefinition, validatePageDefinition } from '../definition';
import { datasetToLeaf, resolvePageTree, resolveSourceNode, type AuditEvent, type ResolveDeps } from '../resolve';
import { decideShareRequest, MyDashboardsError, openPage, requestShare, savePage, type MyDashboardsDeps } from '../service';
import { buildMyRequestsQueries, CLOSED_REQUEST_STATUSES, myRequestsParams } from '../sources/my-requests';
import { olpSalesParams } from '../sources/olp-sales-summary';
import { buildOlpFacts, olpFactPaths } from '../sources/olp-sales-model';
import { checkSourceParams, SOURCE_REGISTRY, type SourceRuntime } from '../sources/registry';
import { SourceAccessError, type AccessRule, type CatalogEntry, type UserFacts, type Viewer } from '../types';

/**
 * "Mis tableros" pilot (2026-12-10). The security model: definition only, data read live with the
 * VIEWER's identity, approved catalog, sensitive columns excluded, sharing through a request.
 */

const OLP = 3;
const GSS = 8;

const sample = [
  'root = Stack([kpis, chart, table])',
  'kpis = Stack([open], "row")',
  'open = SourceStat("my_requests", {view: "list", role: "any"}, "Solicitudes abiertas", "hoy")',
  'chart = SourceChart("my_requests", {view: "by_process"}, "bar", "Por proceso")',
  'table = SourceTable("my_requests", {view: "list"}, "Detalle")',
].join('\n');

const salesPage = 'root = Stack([c])\nc = SourceChart("olp_sales_summary", {groupBy: "month", months: 6}, "line", "Ventas")';

function entry(over: Partial<CatalogEntry> & Pick<CatalogEntry, 'id' | 'key'>): CatalogEntry {
  return {
    label: over.key,
    description: null,
    ownerArea: 'Tecnología',
    companyScope: 'viewer',
    companyId: null,
    allowedColumns: ['id', 'subject', 'process', 'responsible', 'company', 'status', 'created_at', 'age_days', 'group', 'count'],
    excludedColumns: [],
    rowFilter: 'requester_or_responsible',
    maxRows: 200,
    active: true,
    ...over,
  };
}

const myRequestsEntry = entry({ id: 1, key: 'my_requests' });
const salesEntry = entry({
  id: 2,
  key: 'olp_sales_summary',
  companyScope: 'fixed',
  companyId: OLP,
  allowedColumns: ['group', 'net_sales', 'documents', 'gross_profit'],
  rowFilter: 'company_member',
  maxRows: 50,
});
const catalog = new Map([
  [myRequestsEntry.key, myRequestsEntry],
  [salesEntry.key, salesEntry],
]);
const rules: AccessRule[] = [
  { sourceId: 1, companyId: null, departmentId: null, subprocessId: null, userRole: null, userId: null },
  { sourceId: 2, companyId: OLP, departmentId: 8, subprocessId: null, userRole: null, userId: null },
];

const ana: Viewer = { userId: 'u-ana', email: 'ana@gsslatam.com', role: 'user', companyIds: [GSS] };
const olpSeller: Viewer = { userId: 'u-sell', email: 'sell@onelatampharma.com', role: 'user', companyIds: [OLP] };
const facts = (v: Viewer, departmentIds: number[] = []): UserFacts => ({
  userId: v.userId,
  role: v.role,
  companyIds: v.companyIds,
  departmentIds,
  subprocesses: [],
});

function fakeRuntime(over: Partial<SourceRuntime> = {}): SourceRuntime {
  return {
    query: vi.fn(async (q) => (q.text.includes('COUNT(*) AS total') ? [{ total: 2 }] : [{ id: 7, subject: 'A', created_at: new Date('2026-12-01T00:00:00Z'), age_days: 9 }])),
    sapGetAll: vi.fn(async () => []),
    sapEnabled: true,
    ...over,
  };
}

function resolveDeps(viewer: Viewer, departmentIds: number[] = [], runtime = fakeRuntime()): ResolveDeps & { events: AuditEvent[] } {
  const events: AuditEvent[] = [];
  return {
    catalog,
    allowedKeys: allowedSourceKeys([...catalog.values()], rules, facts(viewer, departmentIds)),
    runtime,
    log: async (e) => {
      events.push(e);
    },
    pageId: 1,
    events,
  };
}

describe('page definition validation', () => {
  it('accepts the allowlisted Source components and collects the sources', () => {
    const r = parsePageDefinition(sample);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.sources.map((s) => [s.view, s.source])).toEqual([
      ['stat', 'my_requests'],
      ['chart', 'my_requests'],
      ['table', 'my_requests'],
    ]);
    expect(r.sources[1]).toMatchObject({ chartType: 'bar', params: { view: 'by_process' } });
  });

  it('rejects static data components: a page never stores data', () => {
    expect(parsePageDefinition('root = Stack([t])\nt = DataTable(["a"], [["secret"]])')).toMatchObject({ ok: false });
    expect(parsePageDefinition('root = Stack([s])\ns = StatCard("Ventas", 100)')).toMatchObject({ ok: false });
    expect(parsePageDefinition('root = ApprovalCard("x", "y", [{label: "a", reply: "1"}])')).toMatchObject({ ok: false });
  });

  it('rejects Query/Mutation, unknown components, bad keys and pages without sources', () => {
    expect(parsePageDefinition('q = Query("x")\nroot = Stack([t])\nt = SourceTable("my_requests")').ok).toBe(false);
    expect(parsePageDefinition('root = Stack([x])\nx = Iframe("https://evil")').ok).toBe(false);
    expect(parsePageDefinition('root = Stack([t])\nt = SourceTable("DROP TABLE x")').ok).toBe(false);
    expect(parsePageDefinition('root = Stack([t])\nt = SourceTable("my_requests", {"a b": 1})').ok).toBe(false);
    expect(parsePageDefinition('').ok).toBe(false);
    expect(parsePageDefinition('x'.repeat(30_000)).ok).toBe(false);
  });

  it('limits the number of data components per page', () => {
    const many = Array.from({ length: 41 }, (_, i) => `t${i} = SourceStat("my_requests", {}, "K${i}")`);
    const groups = [0, 11, 22, 33].map((start, g) => `g${g} = Stack([${many.slice(start, start + 11).map((_, i) => `t${start + i}`).join(', ')}])`);
    const spec = [`root = Stack([g0, g1, g2, g3])`, ...groups, ...many].join('\n');
    expect(parsePageDefinition(spec)).toMatchObject({ ok: false, reason: expect.stringContaining('40') });
  });

  it('on save, every source must be allowed for the OWNER (403) and params must be valid (400)', () => {
    const deps = { allowedSourceKeys: new Set(['my_requests']), checkParams: checkSourceParams };
    expect(validatePageDefinition(sample, deps)).toMatchObject({ ok: true, sourceKeys: ['my_requests'] });
    expect(validatePageDefinition(salesPage, deps)).toMatchObject({ ok: false, status: 403 });
    const badParams = 'root = Stack([t])\nt = SourceTable("my_requests", {view: "all_users"})';
    expect(validatePageDefinition(badParams, deps)).toMatchObject({ ok: false, status: 400 });
    const injected = 'root = Stack([t])\nt = SourceTable("my_requests", {userId: "someone-else"})';
    expect(validatePageDefinition(injected, deps)).toMatchObject({ ok: false, status: 400 });
  });

  it('teaches agents the same allowlist the parser enforces', () => {
    const prompt = buildPagePrompt();
    for (const c of ['SourceTable', 'SourceChart', 'SourceStat', 'Stack']) expect(prompt).toContain(c);
    expect([...SOURCE_REGISTRY.keys()].sort()).toEqual(['my_requests', 'olp_sales_summary']);
  });
});

describe('source authorization (viewer identity)', () => {
  it('matches rules on every non-null criterion', () => {
    expect(ruleMatches(rules[0], facts(ana))).toBe(true);
    expect(ruleMatches(rules[1], facts(olpSeller, [8]))).toBe(true);
    expect(ruleMatches(rules[1], facts(olpSeller, [1]))).toBe(false);
    expect(ruleMatches({ ...rules[1], departmentId: null, userId: 'u-other' }, facts(olpSeller))).toBe(false);
  });

  it('a fixed-company source requires membership in that company', () => {
    expect(isSourceAllowed(salesEntry, rules, facts(olpSeller, [8]))).toBe(true);
    // Same department, but no company_user in OLP.
    expect(isSourceAllowed(salesEntry, rules, facts({ ...ana, companyIds: [GSS] }, [8]))).toBe(false);
    expect(isSourceAllowed({ ...salesEntry, active: false }, rules, facts(olpSeller, [8]))).toBe(false);
    // No rule at all = nobody.
    expect(isSourceAllowed(salesEntry, [], facts(olpSeller, [8]))).toBe(false);
  });

  it('a viewer without access gets SourceAccessError (403) and nothing is queried', async () => {
    const deps = resolveDeps(ana);
    const node = { kind: 'source' as const, view: 'table' as const, source: 'olp_sales_summary', params: {} };
    const error = await resolveSourceNode(ana, node, deps).catch((e) => e);
    expect(error).toBeInstanceOf(SourceAccessError);
    expect(error.status).toBe(403);
    expect(deps.runtime.sapGetAll).not.toHaveBeenCalled();
  });

  it('a shared page renders a notice for a denied source and audits the denial', async () => {
    const deps = resolveDeps(ana);
    const parsed = parsePageDefinition(salesPage);
    if (!parsed.ok) throw new Error(parsed.reason);
    const tree = await resolvePageTree(ana, parsed.root, deps);
    expect(JSON.stringify(tree)).toContain('No tiene permiso');
    expect(deps.events).toEqual([expect.objectContaining({ event: 'denied', sourceKey: 'olp_sales_summary', viewerUserId: 'u-ana' })]);
  });

  it('the OLP resolver itself refuses a viewer outside OLP (defense in depth)', async () => {
    const def = SOURCE_REGISTRY.get('olp_sales_summary')!;
    await expect(def.run(ana, {}, salesEntry, fakeRuntime())).rejects.toBeInstanceOf(SourceAccessError);
  });
});

describe('row scoping of my_requests', () => {
  it('binds the viewer id and companies from the session, never from the page', () => {
    const params = myRequestsParams.parse({});
    const q = buildMyRequestsQueries({ ...ana, companyIds: [GSS, OLP] }, params, 200);
    expect(q.rows.inputs).toEqual(
      expect.arrayContaining([
        { name: 'viewer_id', type: 'nvarchar', value: 'u-ana' },
        { name: 'company_0', type: 'int', value: GSS },
        { name: 'company_1', type: 'int', value: OLP },
      ])
    );
    expect(q.rows.text).toContain('rg.id_company IN (@company_0, @company_1)');
    expect(q.rows.text).toContain('(rg.id_requester = @viewer_id OR EXISTS');
    expect(q.rows.text).toContain(`rg.status_req NOT IN (${CLOSED_REQUEST_STATUSES.join(', ')})`);
    expect(q.rows.text).toContain('READ UNCOMMITTED');
    expect(q.rows.text).toContain('TOP (51)');
    expect(q.rows.text).not.toContain('u-ana');
  });

  it('role filters and grouped views keep the same scope', () => {
    const requester = buildMyRequestsQueries(ana, myRequestsParams.parse({ role: 'requester', view: 'by_month' }), 200);
    expect(requester.rows.text).toContain('rg.id_requester = @viewer_id');
    expect(requester.rows.text).toContain('GROUP BY');
    const responsible = buildMyRequestsQueries(ana, myRequestsParams.parse({ role: 'responsible' }), 200);
    expect(responsible.rows.text).toContain('upcrg.id_user = @viewer_id');
    expect(responsible.rows.text).not.toContain('rg.id_requester = @viewer_id OR');
  });

  it('caps rows with the catalog max_rows and refuses a viewer without companies', () => {
    expect(buildMyRequestsQueries(ana, myRequestsParams.parse({ limit: 200 }), 20).rows.text).toContain('TOP (21)');
    expect(() => buildMyRequestsQueries({ ...ana, companyIds: [] }, myRequestsParams.parse({}), 200)).toThrow();
    expect(myRequestsParams.safeParse({ months: 120 }).success).toBe(false);
  });
});

describe('sensitive column exclusion', () => {
  it('drops columns outside allowed_columns and sensitive ones even if the catalog allows them', () => {
    const out = projectDataset(
      {
        columns: [
          { key: 'group', label: 'Cliente' },
          { key: 'net_sales', label: 'Venta', numeric: true },
          { key: 'gross_profit', label: 'Utilidad', numeric: true },
          { key: 'item_cost', label: 'Costo', numeric: true },
        ],
        rows: [{ group: 'X', net_sales: 10, gross_profit: 4, item_cost: 6 }],
        summary: { label: 'Venta', value: 10 },
        truncated: false,
      },
      ['group', 'net_sales', 'gross_profit']
    );
    expect(out.columns.map((c) => c.key)).toEqual(['group', 'net_sales']);
    expect(out.rows).toEqual([{ group: 'X', net_sales: 10 }]);
  });

  it('OLP facts carry only declared fields (no costs) and subtract credit notes', () => {
    const invoices = [
      { DocEntry: 1, DocNum: 11, DocDate: '2026-11-03', CardName: 'Cliente A', SalesPersonCode: 4, DocTotal: 119, VatSum: 19, WTAmount: 0, GrossProfit: 50 },
      { DocEntry: 2, DocNum: 12, DocDate: '2026-11-20', CardName: 'Cliente A', SalesPersonCode: 4, DocTotal: 228, VatSum: 38, WTAmount: 10, Cancelled: 'tNO' },
      { DocEntry: 3, DocNum: 13, DocDate: '2026-12-01', CardName: 'Cliente B', SalesPersonCode: 4, DocTotal: 999, VatSum: 0, Cancelled: 'tYES' },
    ] as never[];
    const credit = [{ DocEntry: 9, DocNum: 9, DocDate: '2026-11-25', CardName: 'Cliente A', DocTotal: 59.5, VatSum: 9.5 }] as never[];
    const rows = buildOlpFacts(invoices, credit, new Map([[4, 'Vendedora']]), false);
    expect(rows.map((r) => r.net_sales)).toEqual([100, 200, -50]);
    for (const row of rows) {
      expect(Object.keys(row).sort()).toEqual(['city', 'company', 'customer', 'date', 'department', 'doc', 'invoice', 'month', 'net_sales', 'salesperson', 'zone']);
    }
  });

  it('builds read-only Service Layer paths without costs and validates the window', () => {
    const p = olpFactPaths({ from: '2026-07-01', to: '2026-12-10' }, false);
    expect(p.invoices).toMatch(/^Invoices\?\$select=DocEntry,DocNum,DocDate,CardCode,CardName,SalesPersonCode,DocTotal,VatSum,WTAmount,Cancelled,TaxExtension&/);
    expect(p.invoices).not.toMatch(/Cost|Profit|Price/);
    expect(() => olpFactPaths({ from: "2026-01-01' or 1 eq 1", to: '2026-12-10' }, false)).toThrow();
    expect(olpSalesParams.safeParse({ groupBy: 'product', months: 6 }).success).toBe(false);
    expect(olpSalesParams.safeParse({ measure: 'units', months: 6 }).success).toBe(false);
    expect(olpSalesParams.safeParse({ groupBy: 'zone', measure: 'net_sales', drill: 'sales' }).success).toBe(true);
    expect(olpSalesParams.safeParse({ groupBy: 'gross_profit' }).success).toBe(false);
  });

  it('a chart needs a grouped view', () => {
    const leaf = datasetToLeaf(
      { kind: 'source', view: 'chart', source: 'my_requests', params: {} },
      { columns: [{ key: 'id', label: 'N.º' }], rows: [{ id: 1 }], summary: { label: 'x', value: 1 }, truncated: false }
    );
    expect(leaf.kind).toBe('notice');
  });
});

function serviceDeps(over: Partial<MyDashboardsDeps> = {}): MyDashboardsDeps & { calls: Record<string, unknown[]> } {
  const calls: Record<string, unknown[]> = { createShareRequest: [], insertPendingShares: [], logEvent: [], decideShare: [], savePageVersion: [] };
  const page = { id: 5, title: 'Mis solicitudes', ownerUserId: 'u-ana', status: 'active', authorAgentCode: null, spec: sample, version: 1, updatedAt: '2026-12-10T00:00:00Z' };
  return {
    hasMenuAccess: async () => true,
    getUserFacts: async (v) => facts(v),
    loadCatalog: async () => ({ catalog, rules }),
    runtime: () => fakeRuntime(),
    logEvent: async (e) => void calls.logEvent.push(e),
    countRecentEvents: async () => 0,
    listPagesForViewer: async () => [],
    getPage: async (id) => (id === 5 ? page : null),
    canViewPage: async (p, userId) => p.ownerUserId === userId,
    countOwnerPages: async () => 0,
    savePageVersion: async (input) => {
      calls.savePageVersion.push(input);
      return { pageId: 6, version: 1 };
    },
    archivePage: async () => undefined,
    findShareProcess: async () => ({ processId: 250, companyId: GSS }),
    findActiveUsersByEmail: async (emails) => emails.filter((e) => e === 'neider@onelatampharma.com').map((email) => ({ id: 'u-neider', email, name: 'Neider' })),
    existingShares: async () => [],
    createShareRequest: async (input) => {
      calls.createShareRequest.push(input);
      return 10301;
    },
    insertPendingShares: async (...args) => void calls.insertPendingShares.push(args),
    listPendingShares: async () => [],
    decideShare: async (...args) => {
      calls.decideShare.push(args);
      return true;
    },
    isAdmin: async (email) => email === 'nicolas.rivera@gsslatam.com',
    ...over,
    calls,
  } as MyDashboardsDeps & { calls: Record<string, unknown[]> };
}

describe('share flow', () => {
  it('"Compartir" creates a SynerLink request and only PENDING rows', async () => {
    const deps = serviceDeps();
    const r = await requestShare(deps, ana, { pageId: 5, emails: 'neider@onelatampharma.com, nobody@x.com', reason: 'seguimiento' });
    expect(r).toEqual({ requestId: 10301, pending: 1, skipped: ['nobody@x.com'] });
    expect(deps.calls.createShareRequest).toEqual([
      expect.objectContaining({ companyId: GSS, processId: 250, requesterId: 'u-ana', subject: 'Compartir tablero "Mis solicitudes"' }),
    ]);
    expect(String((deps.calls.createShareRequest[0] as { description: string }).description)).toContain('my_requests');
    expect(deps.calls.insertPendingShares).toEqual([[5, ['u-neider'], 10301, 'u-ana']]);
    expect(deps.calls.logEvent).toEqual([expect.objectContaining({ event: 'share', pageId: 5 })]);
  });

  it('only the owner can ask to share; nothing is created otherwise', async () => {
    const deps = serviceDeps();
    await expect(requestShare(deps, olpSeller, { pageId: 5, emails: ['neider@onelatampharma.com'], reason: '' })).rejects.toMatchObject({ status: 403 });
    expect(deps.calls.createShareRequest).toHaveLength(0);
  });

  it('only an administrator approves a pending share', async () => {
    const deps = serviceDeps();
    await expect(decideShareRequest(deps, ana, 1, 'approve')).rejects.toMatchObject({ status: 403 });
    await decideShareRequest(deps, { ...ana, email: 'nicolas.rivera@gsslatam.com', userId: 'u-nico' }, 1, 'approve');
    expect(deps.calls.decideShare).toEqual([[1, 'active', 'u-nico']]);
  });
});

describe('open and save', () => {
  it('a viewer who is neither owner nor active grantee gets 403', async () => {
    const deps = serviceDeps();
    await expect(openPage(deps, olpSeller, 5)).rejects.toBeInstanceOf(MyDashboardsError);
    await expect(openPage(deps, olpSeller, 5)).rejects.toMatchObject({ status: 403 });
  });

  it('without the menu subprocess nothing opens', async () => {
    const deps = serviceDeps({ hasMenuAccess: async () => false });
    await expect(openPage(deps, ana, 5)).rejects.toMatchObject({ status: 403 });
  });

  it('the owner opens the page: data resolved with the viewer identity and audited', async () => {
    const deps = serviceDeps();
    const { tree, isOwner } = await openPage(deps, ana, 5);
    expect(isOwner).toBe(true);
    expect(JSON.stringify(tree)).toContain('"kind":"table"');
    const events = (deps.calls.logEvent as AuditEvent[]).map((e) => e.event);
    expect(events[0]).toBe('page_view');
    expect(events.filter((e) => e === 'query')).toHaveLength(3);
  });

  it('rate limit: too many recent queries returns 429', async () => {
    const deps = serviceDeps({ countRecentEvents: async () => 119 });
    await expect(openPage(deps, ana, 5)).rejects.toMatchObject({ status: 429 });
  });

  it('saving with a source the owner may not use is refused (403) and audited', async () => {
    const deps = serviceDeps();
    await expect(savePage(deps, ana, { pageId: null, title: 'Ventas', spec: salesPage, agentCode: 'horus' })).rejects.toMatchObject({ status: 403 });
    expect(deps.calls.savePageVersion).toHaveLength(0);
    const ok = await savePage(deps, ana, { pageId: null, title: '  Mis   solicitudes ', spec: sample, agentCode: 'horus' });
    expect(ok).toMatchObject({ pageId: 6, version: 1, sourceKeys: ['my_requests'] });
    expect(deps.calls.savePageVersion[0]).toMatchObject({ ownerUserId: 'u-ana', title: 'Mis solicitudes', agentCode: 'horus' });
  });

  it('only the owner can save a new version', async () => {
    const deps = serviceDeps();
    await expect(savePage(deps, olpSeller, { pageId: 5, title: 'x', spec: sample, agentCode: null })).rejects.toMatchObject({ status: 403 });
  });
});
