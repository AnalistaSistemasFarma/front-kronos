import { afterAll, describe, expect, it } from 'vitest';
import * as mcp from '../../../mcp/src/tools/dataCatalogPolicy';
import * as mcpPages from '../../../mcp/src/tools/dashboardsPolicy';
import { buildCatalogSource, buildModel, paramsShapeOf } from '../source-factory';
import { installCatalogSources } from '../registry-layer';
import { formatHierarchies } from '../db-format';
import { checkPageFilter, checkSourceParams } from '../../my-dashboards/sources/registry';
import { validatePageDefinition } from '../../my-dashboards/definition';
import type { CatalogSourceConfig } from '../types';
import { requestsConfig, VIEW_COLUMNS } from './fixtures';

/** The catalog rows the MCP reads for a config (same tables the app loads). */
function rowsOf(config: CatalogSourceConfig) {
  const source: mcp.CatalogSourceRow = {
    id_data_source: config.sourceId,
    source_key: config.key,
    max_rows: config.maxRows,
    max_lookback_months: config.maxLookbackMonths,
    date_column: config.dateColumn,
    override_code: config.overrideCode,
  };
  const fields: mcp.CatalogFieldRow[] = [...config.fields]
    .sort((a, b) => a.sortOrder - b.sortOrder)
    .map((f) => ({
      id_data_source: config.sourceId,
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
  const rules: mcp.CatalogRuleRow[] = config.rules.map((r) => ({ id_data_source: config.sourceId, rule_type: r.type, rule_key: r.key }));
  return { source, fields, rules };
}

const history = requestsConfig({ key: 'requests_history', overrideCode: false, sourceId: 3 });
const built = buildCatalogSource(history, new Set(VIEW_COLUMNS), { exec: async () => [], departmentsOf: async () => [] });
const rows = rowsOf(history);
const policy = mcp.buildCatalogPolicy(rows.source, rows.fields, rows.rules, true);
installCatalogSources('parity', new Map([['requests_history', built]]));
afterAll(() => installCatalogSources(null, new Map()));

describe('catalog sources: app and MCP build the same params and model from the same rows', () => {
  it('same shape (with the sensitive grant) and same model mirror', () => {
    const model = buildModel(history);
    expect(policy.shape).toEqual(paramsShapeOf(history, model));
    expect(policy.model.filterable).toEqual(model.dimensions.filter((d) => d.filterable).map((d) => d.key));
    expect(policy.model.dateDimension).toBe(model.dateDimension);
    expect(policy.model.measureAggregations).toEqual(Object.fromEntries(model.measures.map((m) => [m.key, [...m.aggregations]])));
    expect(policy.model.defaultAggregations).toEqual(Object.fromEntries(model.measures.map((m) => [m.key, m.defaultAggregation])));
    expect(policy.model.monthDimensions).toEqual(model.dimensions.filter((d) => d.kind === 'month').map((d) => d.key));
    expect(policy.model.dateDimensions).toEqual(model.dimensions.filter((d) => d.kind === 'date').map((d) => d.key));
    expect(policy.hierarchies).toEqual(model.hierarchies.map((h) => ({ key: h.key, levels: [...h.levels] })));
  });

  it('without the grant the MCP does not offer sensitive fields; blocked never', () => {
    const noGrant = mcp.buildCatalogPolicy(rows.source, rows.fields, rows.rules, false);
    expect(noGrant.fields.map((f) => f.key)).not.toContain('requester');
    expect(policy.fields.map((f) => f.key)).toContain('requester');
    expect(policy.fields.map((f) => f.key)).not.toContain('internal_note');
  });

  const paramCases: Array<Record<string, unknown>> = [
    {},
    { view: 'list', role: 'requester' },
    { view: 'by_process' },
    { view: 'by_internal_note' },
    { view: 'by_sla_status', role: 'responsible', months: 24 },
    { role: 'owner' },
    { months: 25 },
    { limit: 201 },
    { groupBy: 'assignee' },
    { groupBy: 'request', measure: 'days_to_due', sort: 'asc', limit: 50 },
    { measure: 'requests', compare: 'previous_year' },
    { measure: 'requests', calc: 'ytd' },
    { calc: 'forecast' },
    { drill: 'sla' },
    { drill: 'payroll' },
    { sla: 'overdue,due_today' },
    { sla: "overdue' OR 1=1" },
    { userId: 'u-x' },
    { rows: 'process', columns: 'month', values: 'age_days', agg: 'avg' },
  ];
  it.each(paramCases)('same params verdict: %j', (params) => {
    expect(policy.schema.safeParse(params).success).toBe(built.definition.paramsSchema.safeParse(params).success);
  });

  const allowed = new Set(['requests_history']);
  const pages = [
    'root = Stack([t])\nt = SourceTable("requests_history", {view: "list"}, "Detalle")',
    'root = Stack([f, c])\nf = Slicer("assignee", "Asignado")\nc = SourceChart("requests_history", {groupBy: "process", series: "sla_status"}, "stacked")',
    'root = Stack([f, c])\nf = Slicer("internal_note", "Nota")\nc = SourceChart("requests_history", {groupBy: "process"}, "bar")',
    'root = Stack([d, s])\nd = DateRange("date", "Fecha", 12)\ns = SourceStat("requests_history", {measure: "requests", compare: "previous_year"}, "Solicitudes")',
    'root = Stack([c])\nc = SourceChart("requests_history", {groupBy: "month", measure: "requests", calc: "ytd"}, "line")',
    'root = Stack([c])\nc = SourceChart("requests_history", {groupBy: "process", measure: "age_days", calc: "ytd"}, "bar")',
    'root = Stack([p])\np = PivotTable("requests_history", {rows: "process", columns: "sla_status", values: "requests"})',
    'root = Stack([p])\np = PivotTable("requests_history", {rows: "process", values: "age_days", agg: "count"})',
    'root = Stack([c])\nc = SourceChart("requests_history", {drill: "process"}, "bar")',
    'root = Stack([t])\nt = SourceTable("requests_history", {groupBy: "process", series: "status"})',
  ];
  it.each(pages)('same page verdict: %s', (spec) => {
    const app = validatePageDefinition(spec, { allowedSourceKeys: allowed, checkParams: checkSourceParams, checkFilter: checkPageFilter });
    const server = mcpPages.checkPageDefinition(spec, allowed, { params: { requests_history: policy.schema }, models: { requests_history: policy.model } });
    expect(server.ok).toBe(app.ok);
    if (!app.ok && !server.ok) expect(server.status).toBe(app.status);
  });

  it('same derivation params', () => {
    expect(mcp.DERIVATION_PARAMS.request_sla_status.pattern.source).toBe(mcpPages.SLA_PARAM.source);
  });
});
