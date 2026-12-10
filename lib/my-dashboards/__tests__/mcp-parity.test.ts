import { describe, expect, it } from 'vitest';
import { ALLOWED_PAGE_COMPONENTS, PAGE_CHART_TYPES, PAGE_LIBRARY_VERSION, PAGE_LIMITS, validatePageDefinition } from '../definition';
import { checkPageFilter, checkSourceParams, SOURCE_REGISTRY } from '../sources/registry';
import * as mcp from '../../../mcp/src/tools/dashboardsPolicy';
import { TIME_PARAMS_HELP } from '../time-intelligence';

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
  // measures (several series / combo), top (concentration), median
  'root = Stack([c])\nc = SourceChart("olp_sales_summary", {groupBy: "customer", measures: "net_sales:pct,cumulative_pct", limit: 50}, "combo", "Pareto")',
  'root = Stack([c])\nc = SourceChart("olp_sales_summary", {groupBy: "customer", measure: "net_sales"}, "combo", "Sin líneas")',
  'root = Stack([c])\nc = SourceChart("olp_sales_summary", {groupBy: "zone", measures: "net_sales:avg,net_sales:max"}, "bar", "Promedio y máximo")',
  'root = Stack([c])\nc = SourceChart("olp_sales_summary", {groupBy: "zone", measures: "net_sales:median"}, "bar")',
  'root = Stack([c])\nc = SourceChart("olp_sales_summary", {groupBy: "zone", measures: "cumulative_pct,net_sales"}, "bar")',
  'root = Stack([c])\nc = SourceChart("olp_sales_summary", {groupBy: "zone", measures: "gross_profit"}, "bar")',
  'root = Stack([c])\nc = SourceChart("olp_sales_summary", {measures: "net_sales,invoices"}, "bar")',
  'root = Stack([c])\nc = SourceChart("olp_sales_summary", {groupBy: "zone", measures: "net_sales", compare: "previous_year"}, "bar")',
  'root = Stack([t])\nt = SourceTable("olp_sales_summary", {groupBy: "zone", measures: "net_sales,invoices,net_sales:pct"})',
  'root = Stack([t])\nt = SourceTable("olp_sales_summary", {groupBy: "zone", measures: "net_sales,cumulative_pct"})',
  'root = Stack([s])\ns = SourceStat("olp_sales_summary", {groupBy: "customer", top: 5}, "Top 5")',
  'root = Stack([s])\ns = SourceStat("olp_sales_summary", {groupBy: "customer", top: "5,10"}, "Top")',
  'root = Stack([c])\nc = SourceChart("olp_sales_summary", {groupBy: "customer", top: "5,10,20,50"}, "barH", "Concentración")',
  'root = Stack([c])\nc = SourceChart("olp_sales_summary", {top: "5,10"}, "barH")',
  'root = Stack([c])\nc = SourceChart("olp_sales_summary", {groupBy: "customer", top: "5", measure: "net_sales", agg: "avg"}, "barH")',
  'root = Stack([d, c])\nd = DateRange("date", "Fecha", 24)\nc = SourceChart("olp_sales_summary", {groupBy: "month"}, "line")',
  'root = Stack([d, c])\nd = DateRange("date", "Fecha", 25)\nc = SourceChart("olp_sales_summary", {groupBy: "month"}, "line")',
  // Section headings and SourceInsights
  'root = Stack([h, c])\nh = Section("Resumen ejecutivo", "Periodo")\nc = SourceChart("olp_sales_summary", {groupBy: "zone"}, "bar")',
  'root = Stack([h, c])\nh = Section("", "x")\nc = SourceChart("olp_sales_summary", {groupBy: "zone"}, "bar")',
  'root = Stack([h])\nh = Section("Solo título")',
  'root = Stack([i])\ni = SourceInsights("olp_sales_summary", {measure: "net_sales", i1: "share:zone", i2: "top:customer:10", i3: "range:net_sales:avg:zone", i4: "below:units:zone:100"}, "Hallazgos")',
  'root = Stack([i])\ni = SourceInsights("olp_sales_summary", {}, "Hallazgos")',
  'root = Stack([i])\ni = SourceInsights("olp_sales_summary", {i1: "share:gross_profit"})',
  'root = Stack([i])\ni = SourceInsights("olp_sales_summary", {i1: "range:net_sales:avg"})',
  'root = Stack([i])\ni = SourceInsights("olp_sales_summary", {i1: "range:units:count:zone"})',
  'root = Stack([c])\nc = SourceChart("olp_sales_summary", {groupBy: "zone", i1: "share:zone"}, "bar")',
  'root = Stack([t])\nt = SourceTable("my_requests", {groupBy: "process", series: "sla_status"})',
  'root = Stack([c])\nc = SourceChart("my_requests", {drill: "sla"}, "bar", "Explorar ANS")',
  'root = Stack([t])\nt = SourceTable("my_requests", {groupBy: "request", measure: "days_to_due", sort: "asc", limit: 50}, "Detalle")',
  'root = Stack([t])\nt = SourceTable("my_requests", {groupBy: "request", measure: "days_to_due", sort: "up"})',
  'root = Stack([s])\ns = SourceStat("my_requests", {measure: "days_to_due", agg: "sum"}, "X")',
  'root = Stack([p])\np = PivotTable("my_requests", {rows: "process", columns: "sla_status", values: "requests"}, "ANS")',
  // Time intelligence (compare / calc), generic for both sources
  'root = Stack([c])\nc = SourceChart("olp_sales_summary", {groupBy: "month", compare: "previous_year"}, "line", "Vs año anterior")',
  'root = Stack([c])\nc = SourceChart("olp_sales_summary", {groupBy: "month", compare: "previous_period", calc: "variation_pct"}, "bar")',
  'root = Stack([c])\nc = SourceChart("olp_sales_summary", {groupBy: "month", calc: "variation_pct"}, "bar")',
  'root = Stack([c])\nc = SourceChart("olp_sales_summary", {groupBy: "month", calc: "ytd"}, "area")',
  'root = Stack([c])\nc = SourceChart("olp_sales_summary", {groupBy: "zone", calc: "ytd"}, "bar")',
  'root = Stack([c])\nc = SourceChart("olp_sales_summary", {groupBy: "date", calc: "running_total"}, "line")',
  'root = Stack([c])\nc = SourceChart("olp_sales_summary", {groupBy: "zone", calc: "running_total"}, "line")',
  'root = Stack([c])\nc = SourceChart("olp_sales_summary", {groupBy: "zone", calc: "pct_of_total"}, "pie")',
  'root = Stack([c])\nc = SourceChart("olp_sales_summary", {groupBy: "month", measure: "net_sales", agg: "avg", calc: "pct_of_total"}, "bar")',
  'root = Stack([c])\nc = SourceChart("olp_sales_summary", {drill: "sales", compare: "previous_year"}, "bar")',
  'root = Stack([c])\nc = SourceChart("olp_sales_summary", {groupBy: "month", compare: "last_week"}, "bar")',
  'root = Stack([s])\ns = SourceStat("olp_sales_summary", {measure: "net_sales", compare: "previous_year"}, "Venta")',
  'root = Stack([s])\ns = SourceStat("olp_sales_summary", {measure: "net_sales", calc: "ytd", compare: "previous_year"}, "Venta del año")',
  'root = Stack([s])\ns = SourceStat("olp_sales_summary", {measure: "net_sales", calc: "running_total"}, "X")',
  'root = Stack([t])\nt = SourceTable("olp_sales_summary", {groupBy: "month", compare: "previous_year"})',
  'root = Stack([p])\np = PivotTable("olp_sales_summary", {rows: "zone", values: "net_sales", compare: "previous_year"}, "Zonas vs año anterior")',
  'root = Stack([p])\np = PivotTable("olp_sales_summary", {rows: "zone", columns: "month", values: "net_sales", compare: "previous_year"})',
  'root = Stack([p])\np = PivotTable("olp_sales_summary", {rows: "month", values: "net_sales", calc: "running_total"})',
  'root = Stack([p])\np = PivotTable("olp_sales_summary", {rows: "month", values: "net_sales", calc: "ytd"})',
  'root = Stack([s])\ns = SourceStat("my_requests", {measure: "requests", sla: "overdue", calc: "pct_of_total"}, "% vencidas")',
  'root = Stack([c])\nc = SourceChart("my_requests", {groupBy: "month", measure: "age_days", calc: "running_total"}, "line")',
  'root = Stack([c])\nc = SourceChart("my_requests", {groupBy: "process", series: "sla_status", compare: "previous_year"}, "stacked")',
  'root = Stack([c])\nc = SourceChart("my_requests", {groupBy: "month", measure: "requests", compare: "previous_year"}, "bar")',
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
    expect(mcp.TIME_PARAMS_HELP).toBe(TIME_PARAMS_HELP);
  });

  it('same source models (filterable dimensions, date dimension, aggregations)', () => {
    for (const [key, def] of SOURCE_REGISTRY) {
      const model = def.model!;
      const mirror = mcp.SOURCE_MODELS[key];
      expect(mirror.filterable).toEqual(model.dimensions.filter((d) => d.filterable).map((d) => d.key));
      expect(mirror.dateDimension).toBe(model.dateDimension);
      expect(mirror.measureAggregations).toEqual(Object.fromEntries(model.measures.map((m) => [m.key, [...m.aggregations]])));
      expect(Object.keys(mirror.measureAggregations)).toEqual(model.measures.map((m) => m.key));
      expect(mirror.defaultAggregations).toEqual(Object.fromEntries(model.measures.map((m) => [m.key, m.defaultAggregation])));
      expect(mirror.monthDimensions).toEqual(model.dimensions.filter((d) => d.kind === 'month').map((d) => d.key));
      expect(mirror.dateDimensions).toEqual(model.dimensions.filter((d) => d.kind === 'date').map((d) => d.key));
    }
  });

  it.each(cases)('same verdict: %s', (spec) => {
    const app = validatePageDefinition(spec, { allowedSourceKeys: allowed, checkParams: checkSourceParams, checkFilter: checkPageFilter });
    const server = mcp.checkPageDefinition(spec, allowed);
    expect(server.ok).toBe(app.ok);
    if (!app.ok && !server.ok) expect(server.status).toBe(app.status);
  });
});
