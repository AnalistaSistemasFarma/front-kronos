import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { parsePageDefinition, collectFilterNodes, collectSourceNodes } from '../definition';
import { estimateLoad, loadAdvice, LOAD_BUDGET, type CostSource } from '../load-cost';
import { savePage, MyDashboardsError, type MyDashboardsDeps } from '../service';
import type { SliceCompany } from '../loading/slices';
import type { SourceRuntime } from '../sources/registry';

const eight = [1, 2, 3, 6, 7, 8, 9, 10];
const source = (key: string, over: Partial<CostSource> = {}): CostSource => ({ key, label: key, companyIds: eight, maxMonths: 24, listMonths: 12, dateDimension: 'date', ...over });

function estimate(lines: string[], sources: CostSource[], stats: Parameters<typeof estimateLoad>[3] = []) {
  const p = parsePageDefinition(lines.join('\n'));
  if (!p.ok) throw new Error(p.reason);
  const d = collectFilterNodes(p.root).find((f) => f.filter === 'date');
  return estimateLoad(collectSourceNodes(p.root), d ? { dimension: d.dimension, months: d.months ?? 6 } : null, sources, stats);
}

describe('load estimate', () => {
  it('the page that took 5 minutes in production is refused, with the way to fix it', () => {
    const e = estimate(
      [
        'root = Stack([d, a, b, c, e, f, l1, l2, l3])',
        'd = DateRange("date", "Fecha", 6)',
        'a = SourceStat("purchase_orders", {measure: "documents"}, "A")',
        'b = SourceStat("ap_invoices", {measure: "documents"}, "B")',
        'c = SourceStat("goods_receipt_po", {measure: "documents"}, "C")',
        'e = SourceStat("purchase_requests", {measure: "documents"}, "E")',
        'f = SourceStat("outgoing_payments", {measure: "documents"}, "F")',
        'l1 = SourceTable("purchase_orders", {view: "list", limit: 200}, "L1")',
        'l2 = SourceTable("ap_invoices", {view: "list", limit: 200}, "L2")',
        'l3 = SourceTable("goods_receipt_po", {view: "list", limit: 200}, "L3")',
      ],
      ['purchase_orders', 'ap_invoices', 'goods_receipt_po', 'purchase_requests', 'outgoing_payments'].map((k) => source(k))
    );
    expect(e.level).toBe('heavy');
    expect(e.measured).toBe(false);
    // The lists without `months` read 12 months, not the 6 of the page.
    expect(e.sources.find((s) => s.source === 'purchase_orders')).toMatchObject({ companies: 8, months: 12 });
    expect(e.sources.find((s) => s.source === 'purchase_requests')).toMatchObject({ months: 6 });
    const text = loadAdvice(e)!;
    expect(text).toMatch(/^La primera carga tardaría unos 4 minutos\. Lo que más pesa: .*8 empresas × 12 meses/);
    expect(text).toMatch(/months: 7/);
  });

  it('uses the measured history, counts each source once and adds the compared period', () => {
    const lines = [
      'root = Stack([a, b])',
      'a = SourceStat("po", {measure: "documents", months: 3}, "A")',
      'b = SourceStat("po", {measure: "documents", months: 2, compare: "previous_year"}, "B")',
    ];
    const stats = [1, 2].map((companyId) => ({ source: 'po', companyId, msPerMonth: 2_000 }));
    const e = estimate(lines, [source('po', { companyIds: [1, 2] })], stats);
    expect(e).toMatchObject({ measured: true, level: 'ok', seconds: Math.round((2 * (LOAD_BUDGET.baseMsPerCompany + 5 * 2_000)) / 1000) });
    expect(e.sources).toHaveLength(1);
    expect(loadAdvice(e)).toBeNull();
  });

  it('sources that are not read company by company cost nothing', () => {
    expect(estimate(['root = Stack([t])', 't = SourceTable("my_requests", {view: "list"}, "T")'], [])).toMatchObject({ seconds: 0, level: 'ok', sources: [] });
  });

  it('the MCP server uses the same text of this module', () => {
    const read = (p: string) => readFileSync(join(process.cwd(), p), 'utf8');
    expect(read('mcp/src/tools/dashboardLoadCost.ts')).toBe(read('lib/my-dashboards/load-cost.ts'));
  });
});

describe('design guard on save', () => {
  const owner = { userId: 'u1', email: 'u@x.com', role: 'user', companyIds: [3] };
  const spec = (months: number) => `root = Stack([s])\ns = SourceStat("olp_sales_summary", {measure: "net_sales", months: ${months}}, "Venta")`;
  const olp: SliceCompany = { id: 3, name: 'OLP', lane: 'sap:a' };
  function deps(msPerMonth: number, current: string | null) {
    const savePageVersion = vi.fn(async () => ({ pageId: 7, version: 2 }));
    const d = {
      hasMenuAccess: async () => true,
      getUserFacts: async () => ({ userId: 'u1', role: 'user', companyIds: [3], departmentIds: [], subprocesses: [] }),
      loadCatalog: async () => ({
        catalog: new Map([['olp_sales_summary', { id: 2, key: 'olp_sales_summary', label: 'Ventas OLP', description: null, ownerArea: 'x', companyScope: 'fixed', companyId: 3, allowedColumns: ['net_sales', 'month'], excludedColumns: [], rowFilter: 'x', maxRows: 100, active: true }]]),
        rules: [{ sourceId: 2, companyId: null, departmentId: null, subprocessId: null, userRole: null, userId: null }],
      }),
      runtime: () => ({ sapEnabled: true, query: async () => [], sapGetAll: async () => [], sapCompanies: async () => [olp] }) as SourceRuntime,
      logEvent: async () => undefined,
      countRecentEvents: async () => 0,
      countOwnerPages: async () => 0,
      ownerCompanyNames: async () => [],
      getPage: async () => (current ? { id: 7, title: 't', ownerUserId: 'u1', status: 'active', authorAgentCode: null, spec: current, version: 1, updatedAt: '', theme: null } : null),
      savePageVersion,
      loadStats: async () => [{ source: 'olp_sales_summary', companyId: 3, msPerMonth }],
    } as unknown as MyDashboardsDeps;
    return { d, savePageVersion };
  }
  const save = (d: MyDashboardsDeps, months: number, pageId: number | null = null) => savePage(d, owner, { pageId, title: 'Ventas', spec: spec(months), agentCode: null });

  it('light: saved with the estimate; slow: saved with a warning; heavy: refused with the reason', async () => {
    const light = deps(1_000, null);
    expect(await save(light.d, 6)).toMatchObject({ pageId: 7, warning: null, estimate: { seconds: 6, level: 'ok' } });
    expect(await save(deps(15_000, null).d, 6)).toMatchObject({ warning: expect.stringContaining('La primera carga tardaría'), estimate: { level: 'warning' } });
    const heavy = deps(40_000, null);
    await expect(save(heavy.d, 6)).rejects.toMatchObject({ status: 422, message: expect.stringContaining('demasiado pesado') } satisfies Partial<MyDashboardsError>);
    expect(heavy.savePageVersion).not.toHaveBeenCalled();
  });

  it('an existing heavy page can still be edited while it does not get heavier', async () => {
    const same = deps(40_000, spec(6));
    expect(await save(same.d, 6, 7)).toMatchObject({ version: 2, warning: expect.any(String) });
    await expect(save(deps(40_000, spec(6)).d, 9, 7)).rejects.toMatchObject({ status: 422 });
  });

  it('a failure of the estimate never blocks the save', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const { d } = deps(1, null);
    d.loadStats = async () => {
      throw new Error('no table');
    };
    expect(await save(d, 6)).toMatchObject({ pageId: 7, estimate: null, warning: null });
    vi.restoreAllMocks();
  });
});
