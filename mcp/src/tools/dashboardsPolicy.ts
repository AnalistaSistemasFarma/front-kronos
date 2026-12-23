/**
 * "Mis tableros" policy for the kronos MCP (pure: no database).
 *
 * MIRROR of the app rules in lib/my-dashboards (definition.ts, access-rules.ts and the params
 * schemas of sources/*.ts). The MCP cannot import the app code (rootDir src, own package), so the
 * rules are repeated here and lib/my-dashboards/__tests__/mcp-parity.test.ts checks that both
 * sides accept and reject the same definitions. The app re-validates everything when a page is
 * opened (fail closed), so a drift can only make the MCP refuse, never show unauthorized data.
 */
import type { CostNode } from './dashboardLoadCost.js';
import { createLibrary, createParser, defineComponent, type ElementNode } from '@openuidev/lang-core';
import { z as z4 } from 'zod/v4';
import { z } from 'zod';

export const PAGE_LIBRARY_VERSION = 'pages-2';
export const ALLOWED_PAGE_COMPONENTS = ['Stack', 'SourceTable', 'SourceChart', 'SourceStat', 'PivotTable', 'SourceInsights', 'Section', 'Slicer', 'DateRange'] as const;
export const PAGE_POLICY = {
  maxSpecChars: 20_000,
  maxSourceNodes: 40,
  maxDepth: 3,
  maxChildren: 12,
  maxParams: 8,
  maxParamChars: 100,
  maxTitleChars: 200,
  pagesPerOwner: 30,
  savesPerMinute: 10,
  maxFilterNodes: 8,
  maxDateRangeMonths: 24,
} as const;
/** Same as PAGE_CHART_TYPES in lib/my-dashboards/definition.ts. */
export const PAGE_CHART_TYPES = ['bar', 'barH', 'stacked', 'stackedH', 'line', 'area', 'pie', 'donut', 'funnel', 'heatmap', 'combo'] as const;
export const SOURCE_KEY_PATTERN = /^[a-z][a-z0-9_]{1,63}$/;
const PARAM_KEY_PATTERN = /^[a-zA-Z][a-zA-Z0-9_]{0,31}$/;
const DIMENSION_KEY_PATTERN = /^[a-z][a-z0-9_]{0,31}$/;

const paramValue = z4.union([z4.string(), z4.number(), z4.boolean()]);
const sourceProps = { source: z4.string(), params: z4.record(z4.string(), paramValue).optional() };
const SourceTable = defineComponent({ name: 'SourceTable', description: 'Table from an approved data source.', props: z4.object({ ...sourceProps, caption: z4.string().optional() }), component: null });
const SourceChart = defineComponent({
  name: 'SourceChart',
  description: 'Chart of a grouped view of an approved data source.',
  props: z4.object({ ...sourceProps, type: z4.enum(PAGE_CHART_TYPES).optional(), title: z4.string().optional() }),
  component: null,
});
const SourceStat = defineComponent({
  name: 'SourceStat',
  description: 'KPI card with the total of an approved data source.',
  props: z4.object({ ...sourceProps, label: z4.string(), hint: z4.string().optional() }),
  component: null,
});
const PivotTable = defineComponent({
  name: 'PivotTable',
  description: 'Pivot table of an approved data source.',
  props: z4.object({ ...sourceProps, title: z4.string().optional() }),
  component: null,
});
const SourceInsights = defineComponent({
  name: 'SourceInsights',
  description: 'Key findings written from the data of an approved source.',
  props: z4.object({ ...sourceProps, title: z4.string().optional() }),
  component: null,
});
const Section = defineComponent({
  name: 'Section',
  description: 'Section heading of a long page.',
  props: z4.object({ title: z4.string(), subtitle: z4.string().optional() }),
  component: null,
});
const Slicer = defineComponent({
  name: 'Slicer',
  description: 'Global filter bound to a dimension.',
  props: z4.object({ dimension: z4.string(), label: z4.string(), source: z4.string().optional() }),
  component: null,
});
const DateRange = defineComponent({
  name: 'DateRange',
  description: 'Global date range.',
  props: z4.object({ dimension: z4.string(), label: z4.string(), months: z4.number().optional() }),
  component: null,
});
const Stack = defineComponent({
  name: 'Stack',
  description: 'Layout container.',
  props: z4.object({
    children: z4.array(z4.union([SourceTable.ref, SourceChart.ref, SourceStat.ref, PivotTable.ref, SourceInsights.ref, Section.ref, Slicer.ref, DateRange.ref, z4.any()])),
    direction: z4.enum(['row', 'column']).optional(),
  }),
  component: null,
});
const library = createLibrary({ components: [Stack, SourceTable, SourceChart, SourceStat, PivotTable, SourceInsights, Section, Slicer, DateRange], root: 'Stack', id: 'synerlink-pages' });

let cachedParser: ReturnType<typeof createParser> | null = null;
const parser = () => (cachedParser ??= createParser(library.toJSONSchema(), 'Stack'));

const AGG = ['sum', 'avg', 'count', 'min', 'max'] as const;
const MY_REQUESTS_DIMS = ['company', 'process', 'status', 'sla_status', 'month', 'week', 'date', 'request'] as const;
const MY_REQUESTS_MEASURES = ['requests', 'age_days', 'days_to_due'] as const;
/** Same as SLA_PARAM in lib/my-dashboards/sources/my-requests.ts (bucket codes of DUE_BUCKETS, joined with ","). */
export const SLA_PARAM = /^(overdue|due_today|due_soon|on_time|paused|no_sla)(,(overdue|due_today|due_soon|on_time|paused|no_sla)){0,5}$/;
const OLP_DIMS = ['company', 'zone', 'department', 'city', 'salesperson', 'customer', 'invoice', 'product', 'month', 'date'] as const;
const OLP_MEASURES = ['net_sales', 'invoices', 'units'] as const;

/** Declared model of each source (same as the models in lib/my-dashboards/sources/*.ts). */
export interface SourceModelMirror {
  filterable: readonly string[];
  dateDimension: string | null;
  /** Measures in declaration order (the first one is the default measure). */
  measureAggregations: Record<string, readonly string[]>;
  defaultAggregations: Record<string, string>;
  /** Dimensions of kind month / date. */
  monthDimensions: readonly string[];
  /** Groupable dimensions (insights templates). */
  groupable?: readonly string[];
  dateDimensions: readonly string[];
}

export const SOURCE_MODELS: Record<string, SourceModelMirror> = {
  my_requests: {
    filterable: ['company', 'process', 'status', 'sla_status', 'month', 'week'],
    dateDimension: 'date',
    measureAggregations: { requests: ['count'], age_days: ['avg', 'min', 'max', 'sum'], days_to_due: ['min', 'avg', 'max'] },
    defaultAggregations: { requests: 'count', age_days: 'avg', days_to_due: 'min' },
    monthDimensions: ['month'],
    dateDimensions: ['date'],
    groupable: MY_REQUESTS_DIMS,
  },
  olp_sales_summary: {
    filterable: ['company', 'zone', 'department', 'city', 'salesperson', 'customer', 'product', 'month'],
    dateDimension: 'date',
    measureAggregations: { net_sales: ['sum', 'avg', 'min', 'max', 'count'], invoices: ['count'], units: ['sum', 'avg', 'min', 'max'] },
    defaultAggregations: { net_sales: 'sum', invoices: 'count', units: 'sum' },
    monthDimensions: ['month'],
    dateDimensions: ['date'],
    groupable: OLP_DIMS,
  },
};

/** Same as COMPARE_MODES / CALC_MODES in lib/my-dashboards/time-intelligence.ts. */
const COMPARE_MODES = ['previous_year', 'previous_period'] as const;
const CALC_MODES = ['ytd', 'running_total', 'pct_of_total', 'variation_pct'] as const;
/** Same as INSIGHT_KEYS / INSIGHT_PARAM in lib/my-dashboards/analytics.ts. */
const INSIGHT_KEYS = ['i1', 'i2', 'i3', 'i4', 'i5', 'i6'] as const;
const INSIGHT_PARAM = /^(?:share|below|above|top|range):[a-z0-9_:.]{1,90}$/;
/** Same as analyticsParamsShape in lib/my-dashboards/analytics.ts (shared by every model source). */
const MEASURES_PARAM = /^[a-z0-9_:,]{1,100}$/;
const MEASURE_KEY = /^[a-z][a-z0-9_]{0,31}$/;
const TOKEN_SUFFIXES = ['sum', 'avg', 'count', 'min', 'max', 'median', 'pct'];
/** "cumulative_pct", "m" or "m:agg|pct" (checked without a nested-quantifier regex). */
const MEASURE_TOKEN = {
  test(t: string): boolean {
    if (t === 'cumulative_pct') return true;
    const parts = t.split(':');
    return parts.length <= 2 && MEASURE_KEY.test(parts[0] ?? '') && (parts.length === 1 || TOKEN_SUFFIXES.includes(parts[1] ?? ''));
  },
};
const TOP_PARAM = /^[0-9,]{1,23}$/;
const timeParams = {
  compare: z.enum(COMPARE_MODES).optional(),
  calc: z.enum(CALC_MODES).optional(),
  measures: z.string().max(100).regex(MEASURES_PARAM).optional(),
  top: z.union([z.number().int().min(1).max(500), z.string().max(30).regex(TOP_PARAM)]).optional(),
  ...Object.fromEntries(INSIGHT_KEYS.map((k) => [k, z.string().max(100).regex(INSIGHT_PARAM).optional()])),
};
/** Shared time-intelligence params, also used by the catalog sources (dataCatalogPolicy.ts). */
export const TIME_PARAMS_SHAPE = timeParams;

/** Catalog sources ("Catálogo de datos") of the owner: params schema and model by key (dataCatalogPolicy.ts). */
export interface CatalogPolicies {
  params: Record<string, z.ZodTypeAny>;
  models: Record<string, SourceModelMirror>;
}

const VIEW_OF_KIND: Record<string, string> = { SourceTable: 'table', SourceChart: 'chart', SourceStat: 'stat', PivotTable: 'pivot', SourceInsights: 'insights' };

/** Same as checkTimeParams in lib/my-dashboards/time-intelligence.ts. */
function checkTimeParams(model: SourceModelMirror | undefined, params: Record<string, string | number | boolean>, kind: string): string | null {
  if (params.compare === undefined && params.calc === undefined) return null;
  if (!model?.dateDimension) return 'compare and calc need a source with a date dimension';
  const view = VIEW_OF_KIND[kind];
  if (view === 'table') return 'compare and calc apply to SourceChart, SourceStat and PivotTable';
  if (params.drill !== undefined || params.series !== undefined) return 'compare and calc cannot be combined with drill or series';
  const calc = params.calc;
  if (calc === 'variation_pct' && params.compare === undefined) return 'calc variation_pct needs compare';
  const measureKey = String((view === 'pivot' ? params.values : params.measure) ?? params.measure ?? params.values ?? Object.keys(model.measureAggregations)[0] ?? '');
  const agg = params.agg !== undefined ? String(params.agg) : model.defaultAggregations[measureKey];
  if ((calc === 'ytd' || calc === 'running_total' || calc === 'pct_of_total') && (!agg || (agg !== 'sum' && agg !== 'count'))) {
    return `calc ${calc} needs a sum or count measure`;
  }
  const axis = String((view === 'pivot' ? params.rows : params.groupBy) ?? '');
  const chrono = model.monthDimensions.includes(axis) || model.dateDimensions.includes(axis);
  if (calc === 'running_total') {
    if (view === 'stat') return 'calc running_total needs a month or date axis (SourceChart or PivotTable)';
    if (!chrono) return 'calc running_total needs groupBy (or pivot rows) on a month or date dimension';
  }
  if (calc === 'ytd') {
    if (view === 'pivot') return 'calc ytd applies to SourceChart and SourceStat';
    if (view === 'chart' && !model.monthDimensions.includes(axis)) return 'calc ytd on a chart needs groupBy on the month dimension';
  }
  if (view === 'pivot' && params.compare !== undefined && params.columns !== undefined) return 'a compared PivotTable takes no columns (the periods are the columns)';
  return null;
}

/** Params of each source (same as lib/my-dashboards/sources/*.ts). */
export const SOURCE_PARAMS: Record<string, z.ZodTypeAny> = {
  my_requests: z
    .object({
      view: z.enum(['list', 'by_process', 'by_month', 'by_status', 'by_company']).default('list'),
      role: z.enum(['any', 'requester', 'responsible']).default('any'),
      months: z.number().int().min(1).max(24).default(12),
      limit: z.number().int().min(1).max(200).default(50),
      groupBy: z.enum(MY_REQUESTS_DIMS).optional(),
      measure: z.enum(MY_REQUESTS_MEASURES).optional(),
      agg: z.enum(AGG).optional(),
      drill: z.enum(['process', 'sla']).optional(),
      sparkline: z.boolean().optional(),
      rows: z.enum(MY_REQUESTS_DIMS).optional(),
      columns: z.enum(MY_REQUESTS_DIMS).optional(),
      values: z.enum(MY_REQUESTS_MEASURES).optional(),
      sla: z.string().max(80).regex(SLA_PARAM).optional(),
      series: z.enum(MY_REQUESTS_DIMS).optional(),
      sort: z.enum(['asc', 'desc']).optional(),
      ...timeParams,
    })
    .strict(),
  olp_sales_summary: z
    .object({
      groupBy: z.enum(OLP_DIMS).default('month'),
      months: z.number().int().min(1).max(12).default(6),
      limit: z.number().int().min(1).max(200).default(15),
      measure: z.enum(OLP_MEASURES).optional(),
      agg: z.enum(AGG).optional(),
      drill: z.enum(['sales', 'geo']).optional(),
      sparkline: z.boolean().optional(),
      rows: z.enum(OLP_DIMS).optional(),
      columns: z.enum(OLP_DIMS).optional(),
      values: z.enum(OLP_MEASURES).optional(),
      ...timeParams,
    })
    .strict()
    .refine(
      (p) =>
        !(p.groupBy === 'product' || p.rows === 'product' || p.columns === 'product' || p.measure === 'units' || p.values === 'units') ||
        p.months <= 3,
      { message: 'by product or units, at most 3 months' }
    ),
};

function topTiers(value: unknown): number[] {
  if (typeof value === 'number') return [value];
  if (typeof value !== 'string') return [];
  return value.split(',').map((x) => Number(x.trim())).filter((n) => Number.isInteger(n) && n >= 1 && n <= 500);
}

/** Same as checkInsightParams in lib/my-dashboards/analytics.ts. */
function checkInsightParams(model: SourceModelMirror | undefined, params: Record<string, string | number | boolean>, kind: string): string | null {
  const view = VIEW_OF_KIND[kind];
  const texts = INSIGHT_KEYS.map((k) => params[k]).filter((v): v is string => typeof v === 'string');
  if (texts.length === 0) return view === 'insights' ? 'SourceInsights needs at least one of i1..i6' : null;
  if (view !== 'insights') return 'i1..i6 only apply to SourceInsights';
  if (!model) return 'insights need an interactive source';
  const additive = (a: string | undefined) => a === 'sum' || a === 'count';
  const amountKey = String(params.measure ?? Object.keys(model.measureAggregations)[0] ?? '');
  for (const t of texts) {
    const [k, ...rest] = t.split(':');
    let dimension = '';
    let measure: string | null = null;
    let agg: string | null = null;
    if (k === 'share' && rest.length === 1) dimension = rest[0] ?? '';
    else if ((k === 'below' || k === 'above') && rest.length === 3 && Number.isFinite(Number(rest[2]))) [measure, dimension] = [rest[0] ?? '', rest[1] ?? ''];
    else if (k === 'top' && rest.length === 2 && Number.isInteger(Number(rest[1])) && Number(rest[1]) >= 1 && Number(rest[1]) <= 500) dimension = rest[0] ?? '';
    else if (k === 'range' && rest.length === 3 && ['sum', 'avg', 'count', 'min', 'max', 'median'].includes(rest[1] ?? '')) [measure, agg, dimension] = [rest[0] ?? '', rest[1] ?? '', rest[2] ?? ''];
    else return `invalid insight: ${t.slice(0, 40)}`;
    if (model.groupable && !model.groupable.includes(dimension)) return `insight dimension not allowed: ${dimension}`;
    if (measure === null) {
      if (!model.measureAggregations[amountKey] || !additive(model.defaultAggregations[amountKey])) return 'share and top insights need a sum or count measure';
    } else {
      const aggs = model.measureAggregations[measure];
      if (!aggs) return `unknown measure: ${measure}`;
      if (!aggs.includes(agg ?? model.defaultAggregations[measure] ?? '')) return `aggregation not allowed for ${measure}`;
    }
  }
  return null;
}

/** Same as checkAnalyticsParams in lib/my-dashboards/analytics.ts. */
function checkAnalyticsParams(model: SourceModelMirror | undefined, params: Record<string, string | number | boolean>, kind: string): string | null {
  const insightError = checkInsightParams(model, params, kind);
  if (insightError) return insightError;
  const hasMeasures = params.measures !== undefined;
  const hasTop = params.top !== undefined;
  if (!hasMeasures && !hasTop) return null;
  if (!model) return 'measures and top need an interactive source';
  if (hasMeasures && hasTop) return 'use measures or top, not both';
  if (params.drill !== undefined || params.series !== undefined || params.compare !== undefined || params.calc !== undefined) {
    return 'measures and top cannot be combined with drill, series, compare or calc';
  }
  const view = VIEW_OF_KIND[kind];
  const additive = (a: string | undefined) => a === 'sum' || a === 'count';
  if (hasMeasures) {
    if (view === 'stat' || view === 'pivot') return 'measures applies to SourceChart and SourceTable';
    const raw = String(params.measures).split(',').map((t) => t.trim());
    if (raw.length > 6 || raw.some((t) => !MEASURE_TOKEN.test(t))) return 'invalid measures';
    if (raw[0] === 'cumulative_pct') return 'measures must start with a measure';
    for (const t of raw) {
      if (t === 'cumulative_pct') {
        if (view === 'table') return 'cumulative_pct applies to SourceChart';
        continue;
      }
      const [key = '', suffix] = t.split(':');
      const aggs = model.measureAggregations[key];
      if (!aggs) return `unknown measure: ${key}`;
      const agg = suffix && suffix !== 'pct' ? suffix : model.defaultAggregations[key] ?? '';
      if (!aggs.includes(agg)) return `aggregation not allowed for ${key}`;
      if (suffix === 'pct' && !additive(model.defaultAggregations[key])) return `${key}:pct needs a sum or count measure`;
    }
    const [firstKey = '', firstSuffix] = (raw[0] ?? '').split(':');
    const firstAgg = firstSuffix && firstSuffix !== 'pct' ? firstSuffix : model.defaultAggregations[firstKey];
    if (raw.includes('cumulative_pct') && !additive(firstAgg)) return 'cumulative_pct needs a first measure with sum or count';
    if (params.groupBy === undefined) return 'measures needs groupBy';
  }
  if (hasTop) {
    if (view === 'table' || view === 'pivot') return 'top applies to SourceChart and SourceStat';
    const tiers = topTiers(params.top);
    if (tiers.length === 0 || tiers.length > 6) return 'invalid top';
    if (view === 'stat' && tiers.length !== 1) return 'a SourceStat takes one top tier';
    if (typeof params.groupBy !== 'string') return 'top needs groupBy on a groupable dimension';
    const measureKey = String(params.measure ?? Object.keys(model.measureAggregations)[0] ?? '');
    const agg = params.agg !== undefined ? String(params.agg) : model.defaultAggregations[measureKey];
    if (!model.measureAggregations[measureKey] || !additive(agg)) return 'top needs a sum or count measure';
  }
  return null;
}

/** Same extra checks as checkSourceParams in lib/my-dashboards/sources/registry.ts (pivot and aggregation). */
function checkModelParams(model: SourceModelMirror | undefined, kind: string, params: Record<string, string | number | boolean>): string | null {
  if (kind === 'PivotTable') {
    if (!model) return 'this source has no pivot model';
    if (typeof params.rows !== 'string' || typeof params.values !== 'string') return 'PivotTable needs {rows, values}';
    if (params.columns !== undefined && params.columns === params.rows) return 'pivot rows and columns must differ';
  }
  if (params.series !== undefined) {
    if (kind !== 'SourceChart') return 'series only applies to SourceChart';
    if (params.series === params.groupBy || params.drill !== undefined) return 'series needs a groupBy dimension different from it (no drill)';
  }
  const timeError = checkTimeParams(model, params, kind);
  if (timeError) return timeError;
  const analyticsError = checkAnalyticsParams(model, params, kind);
  if (analyticsError) return analyticsError;
  if (params.agg !== undefined && model) {
    const aggs = model.measureAggregations[String(params.values ?? params.measure ?? '')];
    if (!aggs) return 'agg needs a measure';
    if (!aggs.includes(String(params.agg))) return 'aggregation not allowed';
  }
  return null;
}

/** Same as TIME_PARAMS_HELP in lib/my-dashboards/time-intelligence.ts. */
export const TIME_PARAMS_HELP =
  'Time intelligence (any source with a date dimension; SourceChart, SourceStat, PivotTable): compare: "previous_year" | "previous_period" (chart: two series, labels Ene-Dic for previous_year by month, Excel export adds "Variación %"; stat: previous value and variation in the hint; PivotTable without columns: the periods as columns and "Variación %" as total); calc: "ytd" (chart with groupBy "month", or stat) | "running_total" (chart groupBy or pivot rows on month/date) | "pct_of_total" | "variation_pct" (needs compare); ytd, running_total and pct_of_total need a sum or count measure; not with drill or series; each period keeps the source month cap and the oldest date is at most 24 months back.';

export const SOURCE_PARAMS_HELP: Record<string, string> = {
  my_requests:
    `view: "list" | "by_process" | "by_month" | "by_status" | "by_company" (default "list"); role: "any" | "requester" | "responsible"; months: 1-24 (default 12); limit: 1-200 (default 50). Interactive (filters, cross-filter, drill, pivot): groupBy: "company" | "process" | "status" | "sla_status" | "month" | "week" | "date" | "request"; measure: "requests" (count) | "age_days" (avg/min/max/sum) | "days_to_due" (min/avg/max; negative = overdue); agg; drill: "process" (company > process > status > request) | "sla" (sla_status > process > request); sparkline: true; PivotTable {rows, columns, values, agg}. ANS (same rule as the request lists): sla_status values in order "Vencida", "Vence hoy", "Vence en ≤3 días", "A tiempo", "ANS en pausa", "Sin ANS"; sla: fixed block filter by bucket code "overdue" | "due_today" | "due_soon" | "on_time" | "paused" | "no_sla", several joined with "," (e.g. "due_today,due_soon"); series: second dimension of a chart (use type "stacked" or "stackedH", e.g. {groupBy: "process", series: "sla_status"}; with type "heatmap" groupBy is the rows and series the columns, e.g. {groupBy: "process", series: "week"}); week = ISO week (Monday start) of the creation date, labels "Sem 49 · 30 nov" in chronological order; sort: "asc" | "desc" by the measure (e.g. table {groupBy: "request", measure: "days_to_due", sort: "asc"}). Filterable: company, process, status, sla_status, month, week; DateRange("date"). ${TIME_PARAMS_HELP}`,
  olp_sales_summary:
    `groupBy: "company" | "zone" | "department" | "city" | "salesperson" | "customer" | "invoice" | "product" | "month" | "date" (default "month"); measure: "net_sales" (sum/avg/min/max/count) | "invoices" (count) | "units" (sum/avg/min/max); agg; months: 1-12 (default 6; product or units at most 3); limit: 1-200 top rows (default 15); drill: "sales" (company > zone > salesperson > customer > document) | "geo" (zone > department > city > customer); sparkline: true; PivotTable {rows, columns, values, agg}. Filterable: company, zone, department, city, salesperson, customer, product, month; DateRange("date"). ${TIME_PARAMS_HELP}`,
};

class PolicyError extends Error {}
const fail = (reason: string): never => {
  throw new PolicyError(reason);
};

export interface SourceRef {
  source: string;
  params: Record<string, string | number | boolean>;
  kind: string;
}

export interface FilterRef {
  filter: 'values' | 'date';
  dimension: string;
  source?: string;
  /** DateRange: default window. */
  months?: number;
}

function isElement(v: unknown): v is ElementNode {
  return typeof v === 'object' && v !== null && (v as { type?: unknown }).type === 'element';
}

function walk(node: unknown, depth: number, out: SourceRef[], filters: FilterRef[]): void {
  if (!isElement(node)) fail('expected a component');
  const el = node as ElementNode;
  if (!(ALLOWED_PAGE_COMPONENTS as readonly string[]).includes(el.typeName)) fail(`component not allowed: ${el.typeName}`);
  if (el.partial) fail('incomplete component');
  if (el.hasDynamicProps === true) fail('dynamic props are not allowed');
  const p = (el.props ?? {}) as Record<string, unknown>;
  if (el.typeName === 'Stack') {
    if (depth >= PAGE_POLICY.maxDepth) fail('nesting too deep');
    if (!Array.isArray(p.children)) fail('Stack.children: expected a list');
    const children = (p.children as unknown[]).filter((c) => c !== null && c !== undefined);
    if (children.length === 0) fail('empty Stack');
    if (children.length > PAGE_POLICY.maxChildren) fail('Stack.children: too many items');
    if (p.direction !== undefined && p.direction !== null && p.direction !== 'row' && p.direction !== 'column') fail('Stack.direction: unexpected value');
    for (const c of children) walk(c, depth + 1, out, filters);
    return;
  }
  if (el.typeName === 'Section') {
    if (typeof p.title !== 'string' || !p.title.trim()) fail('Section.title: required');
    return;
  }
  if (el.typeName === 'Slicer' || el.typeName === 'DateRange') {
    const dimension = typeof p.dimension === 'string' ? p.dimension.trim() : '';
    if (!DIMENSION_KEY_PATTERN.test(dimension)) fail(`${el.typeName}.dimension: invalid dimension key`);
    if (typeof p.label !== 'string' || !p.label.trim()) fail(`${el.typeName}.label: required`);
    if (el.typeName === 'Slicer') {
      const src = typeof p.source === 'string' ? p.source.trim() : undefined;
      if (src !== undefined && src !== '' && !SOURCE_KEY_PATTERN.test(src)) fail('Slicer.source: invalid data source key');
      filters.push({ filter: 'values', dimension, ...(src ? { source: src } : {}) });
    } else {
      if (p.months !== undefined && p.months !== null && (typeof p.months !== 'number' || !Number.isInteger(p.months) || p.months < 1 || p.months > PAGE_POLICY.maxDateRangeMonths)) fail(`DateRange.months: 1 to ${PAGE_POLICY.maxDateRangeMonths}`);
      filters.push({ filter: 'date', dimension, ...(typeof p.months === 'number' ? { months: p.months } : {}) });
    }
    return;
  }
  const source = typeof p.source === 'string' ? p.source.trim() : '';
  if (!SOURCE_KEY_PATTERN.test(source)) fail(`${el.typeName}.source: invalid data source key`);
  const params: Record<string, string | number | boolean> = {};
  if (p.params !== undefined && p.params !== null) {
    if (typeof p.params !== 'object' || Array.isArray(p.params) || isElement(p.params)) fail(`${el.typeName}.params: expected {key: value}`);
    const entries = Object.entries(p.params as Record<string, unknown>);
    if (entries.length > PAGE_POLICY.maxParams) fail(`${el.typeName}.params: too many parameters`);
    for (const [k, v] of entries) {
      if (!PARAM_KEY_PATTERN.test(k)) fail(`${el.typeName}.params: invalid parameter name`);
      if (typeof v === 'string') {
        if (v.length > PAGE_POLICY.maxParamChars) fail(`${el.typeName}.params.${k}: too long`);
        params[k] = v.trim();
      } else if ((typeof v === 'number' && Number.isFinite(v)) || typeof v === 'boolean') params[k] = v;
      else fail(`${el.typeName}.params.${k}: only text, numbers or true/false`);
    }
  }
  if (el.typeName === 'SourceStat' && (typeof p.label !== 'string' || !p.label.trim())) fail('SourceStat.label: required');
  if (el.typeName === 'SourceChart' && p.type !== undefined && p.type !== null && !(PAGE_CHART_TYPES as readonly unknown[]).includes(p.type)) fail('SourceChart.type: unexpected value');
  if (el.typeName === 'SourceChart' && p.type === 'combo' && (typeof params.measures !== 'string' || params.measures.split(',').filter((t) => t.trim()).length < 2)) {
    fail('SourceChart: a combo chart needs measures with at least two series (the last one is the line)');
  }
  out.push({ source, params, kind: el.typeName });
}

export type PolicyResult =
  | {
      ok: true;
      sourceKeys: string[];
      /** For the load estimate (./dashboardLoadCost.ts). */
      nodes: CostNode[];
      dateRange: { dimension: string; months: number } | null;
    }
  | { ok: false; reason: string; status: 400 | 403 };

/** Allowlist + limits + sources allowed for the OWNER + params. Same contract as validatePageDefinition in the app. */
export function checkPageDefinition(spec: string, allowedSourceKeys: ReadonlySet<string>, catalog?: CatalogPolicies): PolicyResult {
  // A catalog source (listed in `catalog`) wins over the code mirror with the same key: the caller only
  // passes it when the app would serve it (new key, or override_code on).
  const paramsOf = (key: string) => catalog?.params[key] ?? SOURCE_PARAMS[key];
  const modelOf = (key: string) => catalog?.models[key] ?? SOURCE_MODELS[key];
  if (typeof spec !== 'string' || !spec.trim()) return { ok: false, reason: 'empty definition', status: 400 };
  if (spec.length > PAGE_POLICY.maxSpecChars) return { ok: false, reason: 'definition too long', status: 400 };
  const refs: SourceRef[] = [];
  const filters: FilterRef[] = [];
  try {
    const r = parser().parse(spec);
    if (r.meta.errors.length > 0) fail(`invalid block: ${r.meta.errors[0]?.code ?? 'error'}`);
    if (r.meta.incomplete) fail('incomplete block');
    if (r.meta.unresolved.length > 0) fail('unresolved references');
    if (r.queryStatements.length > 0 || r.mutationStatements.length > 0) fail('Query/Mutation are not allowed');
    if (Object.keys(r.stateDeclarations ?? {}).length > 0) fail('$variables are not allowed');
    if (r.rootExpression) fail('dynamic root is not allowed');
    if (!r.root) fail('no root');
    walk(r.root, 0, refs, filters);
  } catch (error) {
    return { ok: false, reason: error instanceof PolicyError ? error.message : 'parser error', status: 400 };
  }
  if (refs.length === 0) return { ok: false, reason: 'the page does not use any data source', status: 400 };
  if (refs.length > PAGE_POLICY.maxSourceNodes) return { ok: false, reason: `more than ${PAGE_POLICY.maxSourceNodes} data components`, status: 400 };
  if (filters.length > PAGE_POLICY.maxFilterNodes) return { ok: false, reason: `more than ${PAGE_POLICY.maxFilterNodes} filters`, status: 400 };
  const seen = new Set<string>();
  for (const f of filters) {
    const id = `${f.filter}:${f.dimension}`;
    if (seen.has(id)) return { ok: false, reason: `duplicated filter: ${f.dimension}`, status: 400 };
    seen.add(id);
  }
  const keys = [...new Set(refs.map((r) => r.source))];
  const denied = keys.filter((k) => !allowedSourceKeys.has(k));
  if (denied.length > 0) return { ok: false, reason: `data source not allowed for the owner: ${denied.join(', ')}`, status: 403 };
  for (const ref of refs) {
    const schema = paramsOf(ref.source);
    if (!schema) return { ok: false, reason: `${ref.source}: unknown data source`, status: 400 };
    if (!schema.safeParse(ref.params).success) return { ok: false, reason: `${ref.source}: invalid parameters`, status: 400 };
    const extra = checkModelParams(modelOf(ref.source), ref.kind, ref.params);
    if (extra) return { ok: false, reason: `${ref.source}: ${extra}`, status: 400 };
  }
  for (const f of filters) {
    if (f.source && !keys.includes(f.source)) return { ok: false, reason: `${f.dimension}: the filter source is not used by the page`, status: 400 };
    const models = (f.source ? [f.source] : keys).flatMap((k) => (modelOf(k) ? [modelOf(k)!] : []));
    const ok = f.filter === 'date' ? models.some((m) => m.dateDimension === f.dimension) : models.some((m) => m.filterable.includes(f.dimension));
    if (!ok) return { ok: false, reason: `${f.dimension}: no source on the page declares this dimension`, status: 400 };
  }
  const date = filters.find((f) => f.filter === 'date');
  return {
    ok: true,
    sourceKeys: keys,
    nodes: refs.map((r) => ({ source: r.source, view: r.kind === 'PivotTable' ? 'pivot' : r.kind === 'SourceInsights' ? 'insights' : 'block', params: r.params })),
    dateRange: date ? { dimension: date.dimension, months: date.months ?? 6 } : null,
  };
}

/** Same rule as lib/my-dashboards/access-rules.ts. */
export interface AccessRuleRow {
  id_data_source: number;
  id_company: number | null;
  id_department: number | null;
  id_subprocess: number | null;
  user_role: string | null;
  id_user: string | null;
}
export interface CatalogRow {
  id_data_source: number;
  source_key: string;
  label: string;
  description: string | null;
  owner_area: string;
  company_scope: string;
  id_company: number | null;
  active: boolean;
}
export interface OwnerFacts {
  userId: string;
  role: string | null;
  companyIds: number[];
  departmentIds: number[];
  subprocesses: Array<{ companyId: number; subprocessId: number }>;
}

export function ruleMatches(rule: AccessRuleRow, f: OwnerFacts): boolean {
  if (rule.id_user !== null && rule.id_user !== f.userId) return false;
  if (rule.user_role !== null && rule.user_role.trim().toLowerCase() !== (f.role ?? '').trim().toLowerCase()) return false;
  if (rule.id_company !== null && !f.companyIds.includes(rule.id_company)) return false;
  if (rule.id_department !== null && !f.departmentIds.includes(rule.id_department)) return false;
  if (rule.id_subprocess !== null && !f.subprocesses.some((s) => s.subprocessId === rule.id_subprocess && (rule.id_company === null || s.companyId === rule.id_company))) return false;
  return true;
}

export function allowedSources(catalog: readonly CatalogRow[], rules: readonly AccessRuleRow[], f: OwnerFacts, catalogKeys: ReadonlySet<string> = new Set()): CatalogRow[] {
  return catalog.filter((c) => {
    if (!c.active || (!SOURCE_PARAMS[c.source_key] && !catalogKeys.has(c.source_key))) return false;
    if (c.company_scope === 'fixed') {
      if (c.id_company === null || !f.companyIds.includes(c.id_company)) return false;
    } else if (f.companyIds.length === 0) return false;
    return rules.some((r) => r.id_data_source === c.id_data_source && ruleMatches(r, f));
  });
}

export function cleanTitle(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const t = value.replace(/\s+/g, ' ').trim();
  return t ? t.slice(0, PAGE_POLICY.maxTitleChars) : null;
}

/** Short guide for the agent (returned by dashboard_sources_list). */
export function pageGuide(): string {
  return [
    'Write the page in OpenUI Lang. Allowed components: Stack([children], "row"|"column"), SourceTable(source, params, caption), SourceChart(source, params, "bar"|"barH"|"stacked"|"stackedH"|"line"|"area"|"pie"|"donut"|"funnel"|"heatmap"|"combo", title), SourceStat(source, params, label, hint), PivotTable(source, {rows, columns, values, agg}, title), SourceInsights(source, {measure, i1..i6}, title), Section(title, subtitle), Slicer(dimension, label) and DateRange("date", label, months).',
    'Interactivity: Slicer and DateRange are global slicers for every block whose source declares the dimension; clicking a bar, slice or table row cross-filters the other blocks; {drill: "<hierarchy>"} drills down level by level; the viewer can change the pivot rows, columns, values and aggregation, and export the current view to Excel.',
    'The page stores only this definition: never data, SQL or URLs. The server fills every component with the data of the person who opens the page.',
    `Use only the sources listed for the owner. SourceChart needs a grouped view. At most ${PAGE_POLICY.maxSourceNodes} data components and ${PAGE_POLICY.maxDepth} levels of Stack.`,
    'Load time: SAP sources are read company by company, so the first load costs sources x companies x months. A detail list (view: "list") reads 12 months unless it says months: write months: 1 to 3 in lists and a short DateRange. dashboard_save answers with the estimate, a warning when it is slow, and refuses a page that would take more than 3 minutes.',
    'Example:',
    'root = Stack([kpis, chart, table])',
    'kpis = Stack([open], "row")',
    'open = SourceStat("my_requests", {view: "list"}, "Solicitudes abiertas")',
    'chart = SourceChart("my_requests", {view: "by_process"}, "bar", "Abiertas por proceso")',
    'table = SourceTable("my_requests", {view: "list"}, "Detalle")',
    'Interactive example (sales):',
    'root = Stack([filters, kpi, byZone, drill, pivot])',
    'filters = Stack([zone, seller, dates], "row")',
    'zone = Slicer("zone", "Zona")',
    'seller = Slicer("salesperson", "Vendedor")',
    'dates = DateRange("date", "Fecha", 6)',
    'kpi = SourceStat("olp_sales_summary", {measure: "net_sales", sparkline: true}, "Venta neta")',
    'byZone = SourceChart("olp_sales_summary", {groupBy: "zone"}, "bar", "Venta por zona")',
    'drill = SourceChart("olp_sales_summary", {drill: "sales"}, "barH", "Explorar ventas")',
    'pivot = PivotTable("olp_sales_summary", {rows: "zone", columns: "month", values: "net_sales", agg: "sum"}, "Zona por mes")',
  ].join('\n');
}

// ---------------------------------------------------------------------------
// Company brand themes ("Línea gráfica", 2026-12-10). Mirror of lib/my-dashboards/themes.ts
// (key -> company names that grant it); the parity test compares both.
// ---------------------------------------------------------------------------

export const THEME_COMPANIES: Record<string, readonly string[]> = {
  gss: ['GSS'],
  olp: ['ONELATAMPHARMA', 'ONELATAMONCO'],
  farmalogica: ['FARMALOGICA S.A.', 'FARMALOGICA'],
  ryan: ['LABORATORIOS RYAN'],
  kelab: ['KELAB'],
  abamia: ['ABAMIA'],
  meditrack: ['MEDITRACK'],
};
export const THEME_KEYS = Object.keys(THEME_COMPANIES);

/** Themes an owner may choose: those of the companies they belong to. */
export function allowedThemeKeys(ownerCompanyNames: readonly string[]): string[] {
  const mine = new Set(ownerCompanyNames.map((n) => n.trim().toUpperCase()));
  return THEME_KEYS.filter((k) => (THEME_COMPANIES[k] ?? []).some((c) => mine.has(c.trim().toUpperCase())));
}

export type ThemePolicyResult = { ok: true; theme: string | null } | { ok: false; reason: string };

export function checkThemeKey(value: string | undefined | null, ownerCompanyNames: readonly string[]): ThemePolicyResult {
  if (value === undefined || value === null || value === '') return { ok: true, theme: null };
  if (!THEME_KEYS.includes(value)) return { ok: false, reason: `línea gráfica desconocida: ${value.slice(0, 40)}` };
  if (!allowedThemeKeys(ownerCompanyNames).includes(value)) return { ok: false, reason: `la persona no pertenece a la empresa de la línea gráfica ${value}` };
  return { ok: true, theme: value };
}

/** Display names used to explain a missing access rule (names only, never data). */
export interface AccessNames {
  companies: ReadonlyMap<number, string>;
  departments: ReadonlyMap<number, string>;
  subprocesses: ReadonlyMap<number, string>;
}

/** Why the owner may not use a source: the missing requirement of each access rule (Spanish, shown to the person). */
export interface SourceDenial {
  key: string;
  label: string;
  ownerArea: string;
  reason: string;
  /** One entry per access rule of the source: what the owner lacks to match it. */
  missingRules: string[];
}

const MAX_EXPLAINED_RULES = 6;

function nameOf(map: ReadonlyMap<number, string>, id: number): string {
  const n = map.get(id)?.trim();
  return n ? `"${n}"` : `#${id}`;
}

/** PURE: the criteria of one access rule that the owner does not meet (empty = the rule matches). */
export function missingCriteria(rule: AccessRuleRow, f: OwnerFacts, names: AccessNames): string[] {
  const out: string[] = [];
  if (rule.id_user !== null && rule.id_user !== f.userId) out.push('usuario: la fuente está habilitada solo para personas específicas y ella no está incluida');
  if (rule.user_role !== null && rule.user_role.trim().toLowerCase() !== (f.role ?? '').trim().toLowerCase()) {
    out.push(`rol "${rule.user_role.trim()}" (la persona tiene el rol "${(f.role ?? '').trim() || 'sin rol'}")`);
  }
  if (rule.id_company !== null && !f.companyIds.includes(rule.id_company)) out.push(`empresa ${nameOf(names.companies, rule.id_company)}`);
  if (rule.id_department !== null && !f.departmentIds.includes(rule.id_department)) out.push(`departamento ${nameOf(names.departments, rule.id_department)}`);
  if (
    rule.id_subprocess !== null &&
    !f.subprocesses.some((s) => s.subprocessId === rule.id_subprocess && (rule.id_company === null || s.companyId === rule.id_company))
  ) {
    const where = rule.id_company !== null ? ` en la empresa ${nameOf(names.companies, rule.id_company)}` : '';
    out.push(`subproceso ${nameOf(names.subprocesses, rule.id_subprocess)}${where}`);
  }
  return out;
}

/**
 * PURE: explanation for a source that exists but the owner may not use (same rule as allowedSources).
 * Returns null when the source is allowed, inactive or not served by the app (never offered).
 */
export function explainSourceDenial(
  c: CatalogRow,
  rules: readonly AccessRuleRow[],
  f: OwnerFacts,
  names: AccessNames,
  catalogKeys: ReadonlySet<string> = new Set()
): SourceDenial | null {
  if (!c.active || (!SOURCE_PARAMS[c.source_key] && !catalogKeys.has(c.source_key))) return null;
  const denial = (reason: string, missingRules: string[] = []): SourceDenial => ({
    key: c.source_key,
    label: c.label,
    ownerArea: c.owner_area,
    reason,
    missingRules,
  });
  if (c.company_scope === 'fixed') {
    if (c.id_company === null) return denial('la fuente es de una sola empresa pero no tiene la empresa configurada en el Catálogo de datos');
    if (!f.companyIds.includes(c.id_company)) {
      return denial(`la fuente es solo de la empresa ${nameOf(names.companies, c.id_company)} y la persona no pertenece a esa empresa`, [
        `empresa ${nameOf(names.companies, c.id_company)}`,
      ]);
    }
  } else if (f.companyIds.length === 0) {
    return denial('la persona no pertenece a ninguna empresa en SynerLink', ['empresa']);
  }
  const own = rules.filter((r) => r.id_data_source === c.id_data_source);
  if (own.length === 0) return denial('la fuente no tiene reglas de acceso en el Catálogo de datos: todavía nadie la puede usar');
  const missing = own.map((r) => missingCriteria(r, f, names));
  if (missing.some((m) => m.length === 0)) return null;
  // Several rules can miss the same thing (e.g. one rule per person): explain each distinct gap once.
  const distinct = [...new Set(missing.map((m) => m.join(' y ')))];
  const missingRules = distinct.slice(0, MAX_EXPLAINED_RULES);
  const more = distinct.length > MAX_EXPLAINED_RULES ? ` (y ${distinct.length - MAX_EXPLAINED_RULES} reglas más)` : '';
  const reason =
    missingRules.length === 1
      ? `a la persona le falta: ${missingRules[0]}`
      : `a la persona le falta cumplir alguna de estas reglas: ${missingRules.map((m, i) => `(${i + 1}) ${m}`).join('; ')}${more}`;
  return denial(reason, missingRules);
}
