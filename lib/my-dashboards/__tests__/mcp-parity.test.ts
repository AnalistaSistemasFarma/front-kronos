import { describe, expect, it } from 'vitest';
import { ALLOWED_PAGE_COMPONENTS, PAGE_CHART_TYPES, PAGE_LIBRARY_VERSION, PAGE_LIMITS, validatePageDefinition } from '../definition';
import { checkPageFilter, checkSourceParams, SOURCE_REGISTRY } from '../sources/registry';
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
  // pages-2: slicers, date range, drill, pivot, measures
  'root = Stack([f, c])\nf = Slicer("zone", "Zona")\nc = SourceChart("olp_sales_summary", {groupBy: "zone"}, "bar", "Zona")',
  'root = Stack([f, c])\nf = Slicer("zone", "Zona")\nc = SourceChart("my_requests", {groupBy: "process"}, "bar")',
  'root = Stack([f, c])\nf = Slicer("invoice", "Doc")\nc = SourceChart("olp_sales_summary", {groupBy: "zone"}, "bar")',
  'root = Stack([f, c])\nf = Slicer("cost", "Costo")\nc = SourceChart("olp_sales_summary", {groupBy: "zone"}, "bar")',
  'root = Stack([f, c])\nf = Slicer("zone", "Zona", "my_requests")\nc = SourceChart("olp_sales_summary", {groupBy: "zone"}, "bar")',
  'root = Stack([f, g, c])\nf = Slicer("zone", "Zona")\ng = Slicer("zone", "Otra")\nc = SourceChart("olp_sales_summary", {groupBy: "zone"}, "bar")',
  'root = Stack([d, c])\nd = DateRange("date", "Fecha", 6)\nc = SourceChart("olp_sales_summary", {groupBy: "month"}, "line")',
  'root = Stack([d, c])\nd = DateRange("date", "Fecha", 13)\nc = SourceChart("olp_sales_summary", {groupBy: "month"}, "line")',
  'root = Stack([d, c])\nd = DateRange("created", "Fecha")\nc = SourceChart("olp_sales_summary", {groupBy: "month"}, "line")',
  'root = Stack([c])\nc = SourceChart("olp_sales_summary", {drill: "sales"}, "barH", "Explorar")',
  'root = Stack([c])\nc = SourceChart("olp_sales_summary", {drill: "payroll"}, "barH")',
  'root = Stack([s])\ns = SourceStat("olp_sales_summary", {measure: "net_sales", sparkline: true}, "Venta")',
  'root = Stack([s])\ns = SourceStat("olp_sales_summary", {measure: "invoices", agg: "sum"}, "Docs")',
  'root = Stack([s])\ns = SourceStat("olp_sales_summary", {agg: "sum"}, "Docs")',
  'root = Stack([s])\ns = SourceStat("olp_sales_summary", {measure: "units"}, "Unidades")',
  'root = Stack([s])\ns = SourceStat("olp_sales_summary", {measure: "units", months: 3}, "Unidades")',
  'root = Stack([p])\np = PivotTable("olp_sales_summary", {rows: "zone", columns: "month", values: "net_sales", agg: "avg"}, "Pivote")',
  'root = Stack([p])\np = PivotTable("olp_sales_summary", {rows: "zone", values: "net_sales"})',
  'root = Stack([p])\np = PivotTable("olp_sales_summary", {rows: "zone"})',
  'root = Stack([p])\np = PivotTable("olp_sales_summary", {rows: "zone", columns: "zone", values: "net_sales"})',
  'root = Stack([p])\np = PivotTable("olp_sales_summary", {rows: "gross_profit", values: "net_sales"})',
  'root = Stack([p])\np = PivotTable("my_requests", {rows: "process", columns: "status", values: "age_days", agg: "count"})',
  'root = Stack([p])\np = PivotTable("my_requests", {rows: "process", columns: "status", values: "requests"})',
  // ANS (sla_status, days_to_due, sla / series / sort params)
  'root = Stack([f, s])\nf = Slicer("sla_status", "ANS")\ns = SourceStat("my_requests", {measure: "requests", sla: "overdue"}, "Vencidas")',
  'root = Stack([s])\ns = SourceStat("my_requests", {measure: "requests", sla: "due_today,due_soon"}, "Por vencer")',
  'root = Stack([s])\ns = SourceStat("my_requests", {measure: "requests", sla: "late"}, "X")',
  'root = Stack([s])\ns = SourceStat("my_requests", {measure: "requests", sla: "overdue,"}, "X")',
  'root = Stack([c])\nc = SourceChart("my_requests", {groupBy: "process", series: "sla_status"}, "stacked", "ANS por proceso")',
  'root = Stack([c])\nc = SourceChart("my_requests", {groupBy: "process", series: "process"}, "stacked")',
  'root = Stack([c])\nc = SourceChart("my_requests", {drill: "sla", series: "status"}, "stacked")',
  'root = Stack([t])\nt = SourceTable("my_requests", {groupBy: "process", series: "sla_status"})',
  'root = Stack([c])\nc = SourceChart("my_requests", {drill: "sla"}, "bar", "Explorar ANS")',
  'root = Stack([t])\nt = SourceTable("my_requests", {groupBy: "request", measure: "days_to_due", sort: "asc", limit: 50}, "Detalle")',
  'root = Stack([t])\nt = SourceTable("my_requests", {groupBy: "request", measure: "days_to_due", sort: "up"})',
  'root = Stack([s])\ns = SourceStat("my_requests", {measure: "days_to_due", agg: "sum"}, "X")',
  'root = Stack([p])\np = PivotTable("my_requests", {rows: "process", columns: "sla_status", values: "requests"}, "ANS")',
];

describe('MCP page policy parity', () => {
  it('same constants', () => {
    expect([...mcp.ALLOWED_PAGE_COMPONENTS]).toEqual([...ALLOWED_PAGE_COMPONENTS]);
    expect(mcp.PAGE_LIBRARY_VERSION).toBe(PAGE_LIBRARY_VERSION);
    expect(mcp.PAGE_POLICY.maxSourceNodes).toBe(PAGE_LIMITS.maxSourceNodes);
    expect(mcp.PAGE_POLICY.maxSpecChars).toBe(PAGE_LIMITS.maxSpecChars);
    expect([...mcp.PAGE_CHART_TYPES]).toEqual([...PAGE_CHART_TYPES]);
    expect(Object.keys(mcp.SOURCE_PARAMS).sort()).toEqual([...SOURCE_REGISTRY.keys()].sort());
    expect(mcp.PAGE_POLICY.maxFilterNodes).toBe(PAGE_LIMITS.maxFilterNodes);
  });

  it('same source models (filterable dimensions, date dimension, aggregations)', () => {
    for (const [key, def] of SOURCE_REGISTRY) {
      const model = def.model!;
      const mirror = mcp.SOURCE_MODELS[key];
      expect(mirror.filterable).toEqual(model.dimensions.filter((d) => d.filterable).map((d) => d.key));
      expect(mirror.dateDimension).toBe(model.dateDimension);
      expect(mirror.measureAggregations).toEqual(Object.fromEntries(model.measures.map((m) => [m.key, [...m.aggregations]])));
    }
  });

  it.each(cases)('same verdict: %s', (spec) => {
    const app = validatePageDefinition(spec, { allowedSourceKeys: allowed, checkParams: checkSourceParams, checkFilter: checkPageFilter });
    const server = mcp.checkPageDefinition(spec, allowed);
    expect(server.ok).toBe(app.ok);
    if (!app.ok && !server.ok) expect(server.status).toBe(app.status);
  });
});
