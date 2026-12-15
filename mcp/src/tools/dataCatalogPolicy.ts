/**
 * "Catálogo de datos" policy for the kronos MCP (pure: no database).
 *
 * MIRROR of lib/data-catalog (params.ts, source-factory.ts buildModel / paramsShapeOf and the
 * derivation params of derivations.ts). The MCP cannot import the app code, so the rules are
 * repeated here and lib/data-catalog/__tests__/mcp-parity.test.ts checks that both sides build
 * the same parameters from the same catalog rows. The app re-validates everything when a page
 * is opened (fail closed): a drift can only make the MCP refuse or a block show a notice,
 * never show unauthorized data.
 *
 * With these rows an agent can build any chart from the fields an administrator approved,
 * without code: dashboard_sources_list returns the fields (labels, kinds, aggregations,
 * filterable / groupable, drill hierarchies) and dashboard_save validates against them.
 */
import { z, type ZodTypeAny } from 'zod';
import { TIME_PARAMS_HELP, TIME_PARAMS_SHAPE, type SourceModelMirror } from './dashboardsPolicy.js';

export const CATALOG_AGG = ['sum', 'avg', 'count', 'min', 'max', 'median'] as const;
/** Same as SENSITIVE_COLUMN_PATTERN in lib/my-dashboards/columns.ts. */
export const SENSITIVE_KEY_PATTERN =
  /(cost|margin|gross_?profit|profit|purchase|stock_?price|salary|payroll|wage|identification|document_?number|phone|e_?mail|address|birth|password|secret|token)/i;

/** Block params that approved derivations add (same as derivations.ts). */
export const DERIVATION_PARAMS: Record<string, { name: string; pattern: RegExp; help: string }> = {
  request_sla_status: {
    name: 'sla',
    pattern: /^(overdue|due_today|due_soon|on_time|paused|no_sla)(,(overdue|due_today|due_soon|on_time|paused|no_sla)){0,5}$/,
    help: 'sla: fixed block filter by SLA bucket "overdue" | "due_today" | "due_soon" | "on_time" | "paused" | "no_sla" (several joined with ",")',
  },
};

export interface CatalogSourceRow {
  id_data_source: number;
  source_key: string;
  max_rows: number;
  max_lookback_months: number;
  date_column: string | null;
  override_code: boolean;
}

export interface CatalogFieldRow {
  id_data_source: number;
  field_key: string;
  label: string;
  kind: string;
  data_type: string;
  allowed_aggs: string | null;
  default_agg: string | null;
  sensitivity: string;
  is_filterable: boolean;
  is_groupable: boolean;
  is_list: boolean;
  hierarchies: string | null;
  derivation: string | null;
  format: string;
  sort_order: number;
}

export interface CatalogRuleRow {
  id_data_source: number;
  rule_type: string;
  rule_key: string | null;
}

export interface CatalogParamsShape {
  groupable: string[];
  measures: string[];
  hierarchies: string[];
  userRuleKeys: string[];
  maxLookbackMonths: number;
  maxRows: number;
  extra: Array<{ name: string; pattern: RegExp }>;
}

function oneOf(values: readonly string[]): ZodTypeAny {
  return values.length > 0 ? z.enum(values as [string, ...string[]]) : z.never();
}

/** Same as buildCatalogParamsSchema in lib/data-catalog/params.ts. */
export function buildCatalogParamsSchema(shape: CatalogParamsShape, common: Record<string, ZodTypeAny> = {}): ZodTypeAny {
  const limit = Math.max(1, Math.min(200, shape.maxRows));
  const base: Record<string, ZodTypeAny> = {
    view: z.enum(['list', ...shape.groupable.map((d) => `by_${d}`)] as [string, ...string[]]).default('list'),
    role: z.enum(['any', ...shape.userRuleKeys] as [string, ...string[]]).default('any'),
    months: z.number().int().min(1).max(shape.maxLookbackMonths).default(Math.min(12, shape.maxLookbackMonths)),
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
    ...common,
  };
  for (const e of shape.extra) base[e.name] = z.string().max(80).regex(e.pattern).optional();
  return z.object(base).strict();
}

function aggs(value: string | null): string[] {
  return (value ?? '')
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter((s) => (CATALOG_AGG as readonly string[]).includes(s));
}

function hierarchiesOf(value: string | null): Array<{ key: string; level: number }> {
  return (value ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
    .map((s) => {
      const [key, level] = s.split(':');
      return { key: (key ?? '').trim(), level: Number(level) };
    })
    .filter((h) => /^[a-z][a-z0-9_]{0,31}$/.test(h.key) && Number.isInteger(h.level) && h.level >= 1 && h.level <= 6);
}

export interface CatalogFieldInfo {
  key: string;
  label: string;
  kind: 'dimension' | 'measure';
  dataType: string;
  aggregations: string[];
  filterable: boolean;
  groupable: boolean;
  format: string;
  sensitive: boolean;
}

export interface CatalogSourcePolicy {
  key: string;
  overrideCode: boolean;
  schema: ZodTypeAny;
  shape: CatalogParamsShape;
  model: SourceModelMirror;
  fields: CatalogFieldInfo[];
  hierarchies: Array<{ key: string; levels: string[] }>;
  help: string;
}

/**
 * Policy of one catalog source for one owner. `sensitiveGranted` = a data_source_access row
 * that matches the owner has can_view_sensitive = 1 (otherwise sensitive fields are not offered).
 */
export function buildCatalogPolicy(
  source: CatalogSourceRow,
  fieldRows: readonly CatalogFieldRow[],
  ruleRows: readonly CatalogRuleRow[],
  sensitiveGranted: boolean
): CatalogSourcePolicy {
  const visible = fieldRows
    .filter((f) => f.id_data_source === source.id_data_source)
    .filter((f) => f.sensitivity !== 'blocked' && (f.sensitivity !== 'sensitive' || sensitiveGranted))
    .filter((f) => /^[a-z][a-z0-9_]{0,31}$/.test(f.field_key) && !SENSITIVE_KEY_PATTERN.test(f.field_key))
    .sort((a, b) => a.sort_order - b.sort_order);
  const fields: CatalogFieldInfo[] = visible.map((f) => ({
    key: f.field_key,
    label: f.label,
    kind: f.kind === 'measure' ? 'measure' : 'dimension',
    dataType: f.data_type,
    aggregations: f.kind === 'measure' ? aggs(f.allowed_aggs) : [],
    filterable: f.kind !== 'measure' && Boolean(f.is_filterable),
    groupable: f.kind !== 'measure' && Boolean(f.is_groupable),
    format: f.format,
    sensitive: f.sensitivity === 'sensitive',
  }));
  if (source.date_column) {
    fields.push({ key: 'month', label: 'Mes', kind: 'dimension', dataType: 'text', aggregations: [], filterable: true, groupable: true, format: 'text', sensitive: false });
    // ISO week of the date column ("Sem 49 · 30 nov"), like lib/data-catalog/source-factory.ts.
    fields.push({ key: 'week', label: 'Semana', kind: 'dimension', dataType: 'text', aggregations: [], filterable: true, groupable: true, format: 'text', sensitive: false });
    fields.push({ key: 'date', label: 'Fecha', kind: 'dimension', dataType: 'date', aggregations: [], filterable: false, groupable: true, format: 'date', sensitive: false });
    fields.push({ key: 'year', label: 'Año', kind: 'dimension', dataType: 'text', aggregations: [], filterable: true, groupable: true, format: 'text', sensitive: false });
    fields.push({ key: 'month_of_year', label: 'Mes del año', kind: 'dimension', dataType: 'text', aggregations: [], filterable: true, groupable: true, format: 'text', sensitive: false });
  }
  const levels = new Map<string, Array<{ key: string; level: number }>>();
  for (const f of visible) {
    if (f.kind === 'measure' || !f.is_groupable) continue;
    for (const h of hierarchiesOf(f.hierarchies)) levels.set(h.key, [...(levels.get(h.key) ?? []), { key: f.field_key, level: h.level }]);
  }
  const hierarchies = [...levels.entries()]
    .map(([key, list]) => ({ key, levels: list.sort((a, b) => a.level - b.level).map((l) => l.key) }))
    .filter((h) => h.levels.length > 1);
  const extraRaw = visible.map((f) => (f.derivation ? DERIVATION_PARAMS[f.derivation] : undefined)).filter((p): p is NonNullable<typeof p> => Boolean(p));
  const extra = [...new Map(extraRaw.map((p) => [p.name, p])).values()];
  const shape: CatalogParamsShape = {
    groupable: fields.filter((f) => f.groupable).map((f) => f.key),
    measures: fields.filter((f) => f.kind === 'measure').map((f) => f.key),
    hierarchies: hierarchies.map((h) => h.key),
    userRuleKeys: ruleRows.filter((r) => r.id_data_source === source.id_data_source && r.rule_type === 'user_column' && r.rule_key).map((r) => r.rule_key!),
    maxLookbackMonths: source.max_lookback_months,
    maxRows: source.max_rows,
    extra: extra.map((p) => ({ name: p.name, pattern: p.pattern })),
  };
  const measureAggregations = Object.fromEntries(fields.filter((f) => f.kind === 'measure').map((f) => [f.key, f.aggregations]));
  const defaultAggregations = Object.fromEntries(
    visible.filter((f) => f.kind === 'measure').map((f) => [f.field_key, aggs(f.default_agg)[0] ?? aggs(f.allowed_aggs)[0] ?? 'count'])
  );
  const filterable = fields.filter((f) => f.filterable).map((f) => f.key);
  const dateDimension = source.date_column ? 'date' : null;
  const help = [
    `view: "list" | ${shape.groupable.map((d) => `"by_${d}"`).join(' | ') || '(none)'} (default "list")`,
    `role: ${['any', ...shape.userRuleKeys].map((r) => `"${r}"`).join(' | ')}`,
    `months: 1-${shape.maxLookbackMonths}`,
    `limit: 1-${Math.max(1, Math.min(200, shape.maxRows))}`,
    'groupBy / rows / columns / series: any groupable field; measure / values: any measure with its aggregations (agg)',
    hierarchies.length ? `drill: ${hierarchies.map((h) => `"${h.key}" (${h.levels.join(' > ')})`).join(' | ')}` : 'no drill',
    'sparkline: true; sort: "asc" | "desc"; PivotTable {rows, columns, values, agg}',
    ...extra.map((p) => p.help),
    dateDimension ? 'DateRange("date")' : 'no date dimension',
    dateDimension
      ? 'date dimensions: "month" (YYYY-MM), "week" (ISO week, Monday start, labels "Sem 49 · 30 nov" in chronological order; e.g. heatmap {groupBy: "process", series: "week"}), "date", "year", "month_of_year" ("Ene"-"Dic")'
      : '',
    dateDimension ? TIME_PARAMS_HELP : '',
  ]
    .filter(Boolean)
    .join('; ');
  return {
    key: source.source_key,
    overrideCode: Boolean(source.override_code),
    schema: buildCatalogParamsSchema(shape, TIME_PARAMS_SHAPE),
    shape,
    model: {
      filterable,
      dateDimension,
      measureAggregations,
      defaultAggregations,
      monthDimensions: dateDimension ? ['month'] : [],
      groupable: shape.groupable,
      dateDimensions: [...fields.filter((f) => f.kind === 'dimension' && f.dataType === 'date').map((f) => f.key).filter((k) => k !== 'date'), ...(dateDimension ? ['date'] : [])],
    },
    fields,
    hierarchies,
    help,
  };
}
