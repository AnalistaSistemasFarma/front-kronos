import { describe, expect, it } from 'vitest';
import { ALLOWED_PAGE_COMPONENTS, PAGE_CHART_TYPES, PAGE_LIBRARY_VERSION, PAGE_LIMITS, validatePageDefinition } from '../definition';
import { checkSourceParams, SOURCE_REGISTRY } from '../sources/registry';
import * as mcp from '../../../mcp/src/tools/dashboardsPolicy';

/**
 * The kronos MCP (dashboard_save) repeats the page policy because it cannot import the app code.
 * Both sides must accept and reject the same definitions.
 */
const allowed = new Set(['my_requests', 'olp_sales_summary']);
const cases = [
  'root = Stack([t])\nt = SourceTable("my_requests", {view: "list"}, "Detalle")',
  'root = Stack([a, b])\na = SourceStat("my_requests", {role: "requester"}, "Mías")\nb = SourceChart("olp_sales_summary", {groupBy: "customer", months: 3, limit: 10}, "bar", "Top")',
  'root = Stack([t])\nt = SourceTable("olp_sales_summary", {groupBy: "product", months: 6})',
  'root = Stack([t])\nt = SourceTable("my_requests", {view: "everything"})',
  'root = Stack([t])\nt = SourceTable("my_requests", {userId: "x"})',
  'root = Stack([t])\nt = SourceTable("unknown_source")',
  'root = Stack([t])\nt = DataTable(["a"], [["x"]])',
  'root = Stack([t])\nt = StatCard("Ventas", 100)',
  'q = Query("x")\nroot = Stack([t])\nt = SourceTable("my_requests")',
  'root = Stack([s])\ns = Stack([x])\nx = Stack([y])\ny = Stack([t])\nt = SourceTable("my_requests")',
  'root = Stack([t])\nt = SourceStat("my_requests", {})',
  'root = Stack([])',
  ...PAGE_CHART_TYPES.map((type) => `root = Stack([c])\nc = SourceChart("my_requests", {view: "by_month"}, "${type}", "Por mes")`),
  'root = Stack([c])\nc = SourceChart("my_requests", {view: "by_month"}, "gauge")',
  'root = Stack([c])\nc = SourceChart("my_requests", {view: "by_month"}, "heatmap")',
  'root = Stack([c])\nc = SourceChart("my_requests", {view: "by_month"}, "radar")',
];

describe('MCP page policy parity', () => {
  it('same constants', () => {
    expect([...mcp.ALLOWED_PAGE_COMPONENTS]).toEqual([...ALLOWED_PAGE_COMPONENTS]);
    expect(mcp.PAGE_LIBRARY_VERSION).toBe(PAGE_LIBRARY_VERSION);
    expect(mcp.PAGE_POLICY.maxSourceNodes).toBe(PAGE_LIMITS.maxSourceNodes);
    expect(mcp.PAGE_POLICY.maxSpecChars).toBe(PAGE_LIMITS.maxSpecChars);
    expect([...mcp.PAGE_CHART_TYPES]).toEqual([...PAGE_CHART_TYPES]);
    expect(Object.keys(mcp.SOURCE_PARAMS).sort()).toEqual([...SOURCE_REGISTRY.keys()].sort());
  });

  it.each(cases)('same verdict: %s', (spec) => {
    const app = validatePageDefinition(spec, { allowedSourceKeys: allowed, checkParams: checkSourceParams });
    const server = mcp.checkPageDefinition(spec, allowed);
    expect(server.ok).toBe(app.ok);
    if (!app.ok && !server.ok) expect(server.status).toBe(app.status);
  });
});
