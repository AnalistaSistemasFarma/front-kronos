/**
 * Block parameters of a catalog source (pure). The same params any code source accepts, with
 * the enums built from the catalog fields: a page can only name declared, visible fields.
 *
 * MIRROR: mcp/src/tools/dataCatalogPolicy.ts builds the same schema for dashboard_save
 * (lib/data-catalog/__tests__/mcp-parity.test.ts compares both).
 *
 *   view: "list" | "by_<groupable dimension>"   static detail list or count by a dimension
 *   role: "any" | <name of a user row rule>     e.g. requester / responsible
 *   months: 1..max_lookback_months             window of the static views
 *   limit: 1..min(200, max_rows)
 *   groupBy, measure, agg, drill, sparkline, rows, columns, values, series, sort   interactive model
 *   compare, calc                                time intelligence (lib/my-dashboards/time-intelligence.ts)
 *   + one param per derivation that declares it (e.g. sla)
 */
import { z, type ZodTypeAny } from 'zod';
import { TIME_PARAMS_HELP, timeParamsShape } from '../my-dashboards/time-intelligence';
import { ANALYTICS_PARAMS_HELP, analyticsParamsShape } from '../my-dashboards/analytics';

/** Dimensions derived from the date column of any catalog source (lib/data-catalog/source-factory.ts). */
export const DATE_DIMENSIONS_HELP =
  'date dimensions: "month" (YYYY-MM), "week" (ISO week, Monday start, labels "Sem 49 · 30 nov" in chronological order; e.g. heatmap {groupBy: "process", series: "week"}), "date", "year", "month_of_year" ("Ene"-"Dic")';

export const CATALOG_AGG = ['sum', 'avg', 'count', 'min', 'max', 'median'] as const;

/** Just what the schema needs (so the MCP mirror can build it from database rows). */
export interface CatalogParamsShape {
  groupable: string[];
  measures: string[];
  hierarchies: string[];
  userRuleKeys: string[];
  maxLookbackMonths: number;
  maxRows: number;
  /** Derivation params: name -> value pattern. */
  extra: Array<{ name: string; pattern: RegExp }>;
}

function oneOf(values: readonly string[]): ZodTypeAny {
  return values.length > 0 ? z.enum(values as [string, ...string[]]) : z.never();
}

export function defaultMonths(shape: Pick<CatalogParamsShape, 'maxLookbackMonths'>): number {
  return Math.min(12, shape.maxLookbackMonths);
}

export function maxLimit(shape: Pick<CatalogParamsShape, 'maxRows'>): number {
  return Math.max(1, Math.min(200, shape.maxRows));
}

export function buildCatalogParamsSchema(shape: CatalogParamsShape): ZodTypeAny {
  const limit = maxLimit(shape);
  const base: Record<string, ZodTypeAny> = {
    view: z.enum(['list', ...shape.groupable.map((d) => `by_${d}`)] as [string, ...string[]]).default('list'),
    role: z.enum(['any', ...shape.userRuleKeys] as [string, ...string[]]).default('any'),
    months: z.number().int().min(1).max(shape.maxLookbackMonths).default(defaultMonths(shape)),
    limit: z.number().int().min(1).max(limit).default(Math.min(50, limit)),
    groupBy: oneOf(shape.groupable).optional(),
    measure: oneOf(shape.measures).optional(),
    agg: z.enum(CATALOG_AGG).optional(),
    drill: oneOf(shape.hierarchies).optional(),
    sparkline: z.boolean().optional(),
    rows: oneOf(shape.groupable).optional(),
    columns: oneOf(shape.groupable).optional(),
    values: oneOf(shape.measures).optional(),
    series: oneOf(shape.groupable).optional(),
    sort: z.enum(['asc', 'desc']).optional(),
    // Generic time intelligence (compare / calc), shared by every model source.
    ...timeParamsShape,
    ...analyticsParamsShape,
  };
  for (const e of shape.extra) base[e.name] = z.string().max(80).regex(e.pattern).optional();
  return z.object(base).strict();
}

/** One-line help for agents (dashboard_sources_list). */
export function catalogParamsHelp(shape: CatalogParamsShape & { measureAggs: Record<string, string[]>; filterable: string[]; dateDimension: string | null; extraHelp: string[] }): string {
  const q = (xs: readonly string[]) => xs.map((x) => `"${x}"`).join(' | ') || '(none)';
  const parts = [
    `view: "list" | ${q(shape.groupable.map((d) => `by_${d}`))} (default "list")`,
    `role: ${q(['any', ...shape.userRuleKeys])}`,
    `months: 1-${shape.maxLookbackMonths} (default ${defaultMonths(shape)})`,
    `limit: 1-${maxLimit(shape)}`,
    `Interactive: groupBy: ${q(shape.groupable)}`,
    `measure: ${shape.measures.map((m) => `"${m}" (${(shape.measureAggs[m] ?? []).join('/')})`).join(' | ') || '(none)'}`,
    'agg',
    `drill: ${q(shape.hierarchies)}`,
    'sparkline: true',
    'series (SourceChart, second dimension)',
    'sort: "asc" | "desc"',
    'PivotTable {rows, columns, values, agg}',
    ...shape.extraHelp,
    `Filterable: ${shape.filterable.join(', ') || '(none)'}`,
    shape.dateDimension ? `DateRange("${shape.dateDimension}")` : 'no date dimension',
    ...(shape.dateDimension ? [DATE_DIMENSIONS_HELP] : []),
    ...(shape.dateDimension ? [TIME_PARAMS_HELP] : []),
    ANALYTICS_PARAMS_HELP,
  ];
  return `${parts.join('; ')}.`;
}
