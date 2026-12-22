/**
 * Source contract for interactive dashboards (pure: no database, no React).
 *
 * Each data source DECLARES its model:
 *   - dimensions (filterable and/or groupable, optional hierarchy membership);
 *   - measures (with the aggregations they allow);
 *   - hierarchies for drill-down (ordered dimension keys);
 *   - the date dimension a DateRange binds to, and row caps.
 *
 * The server loads the viewer-scoped "facts" of a source with parameterized
 * queries (sources/*.ts) and this module filters, groups and aggregates them
 * in memory. Every request coming from the browser (filters, group-by, drill
 * path, pivot layout) is validated against the declaration first: unknown,
 * non-filterable, non-groupable, sensitive or catalog-excluded fields are
 * rejected. The client never sends SQL, OData or field expressions.
 */
import { isSensitiveColumn } from './columns';
import { compareWeeks } from './week';

export const AGGREGATIONS = ['sum', 'avg', 'count', 'min', 'max', 'median'] as const;
export type Aggregation = (typeof AGGREGATIONS)[number];

export type FactValue = string | number | null;
/** One viewer-scoped row loaded by a source (dimension keys -> text, measure keys -> number). */
export type FactRow = Record<string, FactValue>;

export interface DimensionDecl {
  key: string;
  label: string;
  filterable: boolean;
  groupable: boolean;
  /** 'month', 'date' and 'week' sort ascending (chronological); 'text' sorts by value. 'week' values are labels "Sem 49 · 30 nov" (./week.ts). */
  kind: 'text' | 'month' | 'date' | 'week';
  /** true when the value only exists on line-level facts (product). */
  lineLevel?: boolean;
  /** Fixed display order of the values (e.g. SLA buckets); values not listed go last. */
  order?: readonly string[];
}

export interface MeasureDecl {
  key: string;
  label: string;
  aggregations: readonly Aggregation[];
  defaultAggregation: Aggregation;
  /** 'percent': the values are already percentages (0–100), e.g. the average of a 0/100 flag = a rate. */
  format: 'money' | 'count' | 'number' | 'percent';
  /**
   * 'count_distinct_doc' counts distinct values of the `doc` fact field (invoices),
   * instead of adding the field. Only `count` is allowed for those.
   */
  distinctOf?: string;
  lineLevel?: boolean;
  /**
   * true: avg / min / max / median without any value are "missing" (NaN) instead of 0, so a step
   * nobody recorded is never shown as "0 hours". Shown as MISSING_TEXT; null once sent as JSON.
   */
  emptyIsMissing?: boolean;
}

/** What a missing aggregate shows (see MeasureDecl.emptyIsMissing). */
export const MISSING_TEXT = 'Sin registro';

/** true for a missing aggregate: NaN on the server, null after the JSON trip to the browser. */
export function isMissing(value: number | null | undefined): boolean {
  return !Number.isFinite(value as number);
}

/** Order of two aggregates (dir 1 = largest first); missing ones always go last. */
function compareValues(a: number | undefined, b: number | undefined, dir: number): number {
  const x = a ?? 0;
  const y = b ?? 0;
  if (Number.isNaN(x) || Number.isNaN(y)) return Number(Number.isNaN(x)) - Number(Number.isNaN(y));
  return dir * (y - x);
}

export interface HierarchyDecl {
  key: string;
  label: string;
  levels: readonly string[];
}

export interface SourceModel {
  dimensions: readonly DimensionDecl[];
  measures: readonly MeasureDecl[];
  hierarchies: readonly HierarchyDecl[];
  /** Dimension a DateRange binds to (values YYYY-MM-DD). */
  dateDimension: string | null;
  /** Max months a query may span (header facts / line facts). */
  maxMonths: number;
  maxLineMonths: number;
  /** Facts loaded per query (safety cap before aggregation). */
  maxFacts: number;
  /** Oldest month a comparison (compare / ytd) may read, counted back from today (default 24). */
  maxLookbackMonths?: number;
}

export const QUERY_LIMITS = {
  maxFilters: 8,
  maxFilterValues: 50,
  maxValueChars: 120,
  maxGroupBy: 2,
  maxDrillDepth: 6,
  maxPivotColumns: 24,
  maxSlicerValues: 300,
} as const;

/**
 * Removes from the model every field the catalog does not allow
 * (data_source.allowed_columns) or that looks sensitive (columns.ts).
 * Hierarchies keep only their allowed levels.
 */
export function effectiveModel(model: SourceModel, allowedColumns: readonly string[]): SourceModel {
  const allowed = new Set(allowedColumns.map((c) => c.trim().toLowerCase()).filter(Boolean));
  const ok = (key: string) => allowed.has(key.toLowerCase()) && !isSensitiveColumn(key);
  const dimensions = model.dimensions.filter((d) => ok(d.key));
  const dimKeys = new Set(dimensions.map((d) => d.key));
  return {
    ...model,
    dimensions,
    measures: model.measures.filter((m) => ok(m.key)),
    hierarchies: model.hierarchies
      .map((h) => ({ ...h, levels: h.levels.filter((l) => dimKeys.has(l)) }))
      .filter((h) => h.levels.length > 1),
    dateDimension: model.dateDimension && dimKeys.has(model.dateDimension) ? model.dateDimension : null,
  };
}

export function findDimension(model: SourceModel, key: string): DimensionDecl | undefined {
  return model.dimensions.find((d) => d.key === key);
}

export function findMeasure(model: SourceModel, key: string): MeasureDecl | undefined {
  return model.measures.find((m) => m.key === key);
}

export interface DimensionFilter {
  dimension: string;
  values: string[];
}

export interface DateRangeValue {
  from: string;
  to: string;
}

export interface MeasureRef {
  key: string;
  agg: Aggregation;
}

/** A validated query over the facts of one source. */
export interface DataQuery {
  groupBy: string[];
  measures: MeasureRef[];
  filters: DimensionFilter[];
  dateRange: DateRangeValue | null;
  limit: number;
  /** Rows of a non-ordered dimension sort by the first measure: 'desc' (default) or 'asc'. */
  sort?: 'asc' | 'desc';
}

export class QueryValidationError extends Error {}

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

export function isValidDate(value: unknown): value is string {
  if (typeof value !== 'string' || !DATE_PATTERN.test(value)) return false;
  const d = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value;
}

function bad(message: string): never {
  throw new QueryValidationError(message);
}

/** Validates a filter list against the declaration (unknown / non-filterable / sensitive -> error). */
export function validateFilters(model: SourceModel, filters: readonly DimensionFilter[]): DimensionFilter[] {
  if (filters.length > QUERY_LIMITS.maxFilters) bad('too many filters');
  return filters.map((f) => {
    const dim = findDimension(model, f.dimension);
    if (!dim) bad(`unknown dimension: ${String(f.dimension).slice(0, 40)}`);
    if (!dim.filterable) bad(`dimension is not filterable: ${dim.key}`);
    if (!Array.isArray(f.values) || f.values.length === 0) bad(`empty filter: ${dim.key}`);
    if (f.values.length > QUERY_LIMITS.maxFilterValues) bad(`too many values: ${dim.key}`);
    const values = f.values.map((v) => {
      if (typeof v !== 'string' || v.length > QUERY_LIMITS.maxValueChars) bad(`invalid value: ${dim.key}`);
      return v;
    });
    return { dimension: dim.key, values };
  });
}

export function validateDateRange(model: SourceModel, range: DateRangeValue | null, lineLevel: boolean): DateRangeValue | null {
  if (!range) return null;
  if (!model.dateDimension) bad('the source has no date dimension');
  if (!isValidDate(range.from) || !isValidDate(range.to)) bad('invalid date range');
  if (range.from > range.to) bad('the start date is after the end date');
  const months = monthsSpanned(range.from, range.to);
  const max = lineLevel ? model.maxLineMonths : model.maxMonths;
  if (months > max) bad(`the date range spans more than ${max} months`);
  return { from: range.from, to: range.to };
}

/** Number of calendar months touched by [from, to] (YYYY-MM-DD). */
export function monthsSpanned(from: string, to: string): number {
  const [fy, fm] = from.split('-').map(Number);
  const [ty, tm] = to.split('-').map(Number);
  return (ty - fy) * 12 + (tm - fm) + 1;
}

/** Validates a full query (group-by, measures, filters, date range, limit). */
export function validateQuery(
  model: SourceModel,
  input: { groupBy?: readonly string[]; measures?: readonly MeasureRef[]; filters?: readonly DimensionFilter[]; dateRange?: DateRangeValue | null; limit?: number },
  maxRows: number
): DataQuery {
  const groupBy = [...(input.groupBy ?? [])];
  if (groupBy.length > QUERY_LIMITS.maxGroupBy) bad('too many group-by dimensions');
  for (const key of groupBy) {
    const dim = findDimension(model, key);
    if (!dim) bad(`unknown dimension: ${String(key).slice(0, 40)}`);
    if (!dim.groupable) bad(`dimension is not groupable: ${key}`);
  }
  const measures = (input.measures ?? []).map((m) => {
    const decl = findMeasure(model, m.key);
    if (!decl) bad(`unknown measure: ${String(m.key).slice(0, 40)}`);
    if (!decl.aggregations.includes(m.agg)) bad(`aggregation not allowed for ${decl.key}: ${String(m.agg).slice(0, 10)}`);
    return { key: decl.key, agg: m.agg };
  });
  if (measures.length === 0) bad('at least one measure');
  const filters = validateFilters(model, input.filters ?? []);
  const lineLevel = needsLineFacts(model, groupBy, measures.map((m) => m.key), filters.map((f) => f.dimension));
  const dateRange = validateDateRange(model, input.dateRange ?? null, lineLevel);
  const limit = Math.max(1, Math.min(Math.floor(input.limit ?? maxRows), maxRows));
  return { groupBy, measures, filters, dateRange, limit };
}

/** true when any referenced field only exists on line-level facts. */
export function needsLineFacts(model: SourceModel, dims: readonly string[], measures: readonly string[], filterDims: readonly string[] = []): boolean {
  return (
    [...dims, ...filterDims].some((k) => findDimension(model, k)?.lineLevel) ||
    measures.some((k) => findMeasure(model, k)?.lineLevel)
  );
}

// ---------------------------------------------------------------------------
// Aggregation engine
// ---------------------------------------------------------------------------

export function keyOf(value: FactValue): string {
  if (value === null || value === undefined || value === '') return '—';
  return String(value);
}

/** The blocks of a page ask for the same few filters over the same facts: keep the last results. */
const filteredFacts = new WeakMap<readonly FactRow[], Map<string, FactRow[]>>();
const MAX_FILTER_RESULTS = 6;

/** Facts that pass every filter and the date range (do not modify the returned list). */
export function applyFilters(facts: readonly FactRow[], filters: readonly DimensionFilter[], dateRange: DateRangeValue | null, dateDimension: string | null): FactRow[] {
  const key = JSON.stringify([filters, dateRange, dateDimension]);
  const known = filteredFacts.get(facts) ?? new Map<string, FactRow[]>();
  const hit = known.get(key);
  if (hit) return hit;
  const result = filterFacts(facts, filters, dateRange, dateDimension);
  if (known.size >= MAX_FILTER_RESULTS) known.delete(known.keys().next().value as string);
  known.set(key, result);
  filteredFacts.set(facts, known);
  return result;
}

function filterFacts(facts: readonly FactRow[], filters: readonly DimensionFilter[], dateRange: DateRangeValue | null, dateDimension: string | null): FactRow[] {
  const sets = filters.map((f) => ({ dim: f.dimension, values: new Set(f.values) }));
  return facts.filter((row) => {
    for (const s of sets) if (!s.values.has(keyOf(row[s.dim] ?? null))) return false;
    if (dateRange && dateDimension) {
      const d = String(row[dateDimension] ?? '');
      if (!d || d < dateRange.from || d > dateRange.to) return false;
    }
    return true;
  });
}

interface Accumulator {
  sum: number;
  count: number;
  min: number;
  max: number;
  distinct?: Set<string>;
  /** Every value, kept only for the median. */
  values?: number[];
}

function newAcc(keepValues = false): Accumulator {
  return { sum: 0, count: 0, min: Number.POSITIVE_INFINITY, max: Number.NEGATIVE_INFINITY, ...(keepValues ? { values: [] } : {}) };
}

/** Median of a list (average of the two central values when the count is even); 0 when empty. */
export function median(values: readonly number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function addTo(acc: Accumulator, row: FactRow, measure: MeasureDecl): void {
  if (measure.distinctOf) {
    const id = row[measure.distinctOf];
    if (id === null || id === undefined) return;
    (acc.distinct ??= new Set()).add(String(id));
    acc.count = acc.distinct.size;
    return;
  }
  const raw = row[measure.key];
  if (raw === null || raw === undefined || raw === '') return;
  const v = Number(raw);
  if (!Number.isFinite(v)) return;
  acc.sum += v;
  acc.count += 1;
  acc.values?.push(v);
  if (v < acc.min) acc.min = v;
  if (v > acc.max) acc.max = v;
}

function finish(acc: Accumulator, agg: Aggregation, measure: MeasureDecl): number {
  if (measure.distinctOf) return acc.count;
  if (measure.emptyIsMissing && acc.count === 0 && agg !== 'count' && agg !== 'sum') return Number.NaN;
  switch (agg) {
    case 'sum':
      return acc.sum;
    case 'count':
      return acc.count;
    case 'avg':
      return acc.count > 0 ? acc.sum / acc.count : 0;
    case 'min':
      return acc.count > 0 ? acc.min : 0;
    case 'max':
      return acc.count > 0 ? acc.max : 0;
    case 'median':
      return median(acc.values ?? []);
  }
}

export interface GroupedRow {
  keys: string[];
  values: number[];
}

export interface GroupedResult {
  groupBy: string[];
  measures: MeasureRef[];
  rows: GroupedRow[];
  totals: number[];
  /** Rows dropped by the limit. */
  hiddenRows: number;
  factCount: number;
}

function sortKeysFor(model: SourceModel, dim: string): 'chrono' | 'value' {
  const d = findDimension(model, dim);
  return d && (d.kind === 'month' || d.kind === 'date' || d.kind === 'week') ? 'chrono' : 'value';
}

/** Chronological comparator of a month / date / week dimension, or null for other kinds. */
export function chronoOrder(model: SourceModel, dim: string | null | undefined): ((a: string, b: string) => number) | null {
  const d = dim ? findDimension(model, dim) : undefined;
  if (d?.kind === 'week') return compareWeeks;
  if (d?.kind === 'month' || d?.kind === 'date') return (a, b) => a.localeCompare(b);
  return null;
}

/** Comparator of a dimension with a declared value order (unlisted values last), or null. */
export function declaredOrder(model: SourceModel, dim: string | null | undefined): ((a: string, b: string) => number) | null {
  return orderComparator(dim ? findDimension(model, dim)?.order : undefined);
}

function orderComparator(order: readonly string[] | undefined): ((a: string, b: string) => number) | null {
  if (!order?.length) return null;
  const rank = (v: string) => {
    const i = order.indexOf(v);
    return i < 0 ? order.length : i;
  };
  return (a, b) => rank(a) - rank(b) || a.localeCompare(b, 'es');
}

/** Groups and aggregates facts (pure). Chronological dimensions sort ascending; others by the first measure, descending. */
export function aggregate(model: SourceModel, facts: readonly FactRow[], q: DataQuery): GroupedResult {
  const filtered = applyFilters(facts, q.filters, q.dateRange, model.dateDimension);
  const decls = q.measures.map((m) => findMeasure(model, m.key)!);
  const keep = q.measures.map((m) => m.agg === 'median');
  const groups = new Map<string, { keys: string[]; accs: Accumulator[] }>();
  const totalAccs = decls.map((_, i) => newAcc(keep[i]));
  for (const row of filtered) {
    const keys = q.groupBy.map((g) => keyOf(row[g] ?? null));
    const id = keys.length === 1 ? keys[0] : JSON.stringify(keys);
    let g = groups.get(id);
    if (!g) {
      g = { keys, accs: decls.map((_, i) => newAcc(keep[i])) };
      groups.set(id, g);
    }
    decls.forEach((d, i) => {
      addTo(g!.accs[i], row, d);
      addTo(totalAccs[i], row, d);
    });
  }
  let rows: GroupedRow[] = [...groups.values()].map((g) => ({
    keys: g.keys,
    values: g.accs.map((a, i) => finish(a, q.measures[i].agg, decls[i])),
  }));
  const ordered = q.groupBy.length > 0 ? declaredOrder(model, q.groupBy[0]) : null;
  const dir = q.sort === 'asc' ? -1 : 1;
  if (ordered) {
    rows.sort((a, b) => ordered(a.keys[0], b.keys[0]) || a.keys.join().localeCompare(b.keys.join()));
  } else if (q.groupBy.length > 0 && sortKeysFor(model, q.groupBy[0]) === 'chrono') {
    const chrono = chronoOrder(model, q.groupBy[0])!;
    rows.sort((a, b) => chrono(a.keys[0], b.keys[0]) || a.keys.join('\u0000').localeCompare(b.keys.join('\u0000')));
  } else {
    rows.sort((a, b) => compareValues(a.values[0], b.values[0], dir) || a.keys.join().localeCompare(b.keys.join()));
  }
  const hiddenRows = Math.max(0, rows.length - q.limit);
  rows = rows.slice(0, q.limit);
  return {
    groupBy: q.groupBy,
    measures: q.measures,
    rows,
    totals: totalAccs.map((a, i) => finish(a, q.measures[i].agg, decls[i])),
    hiddenRows,
    factCount: filtered.length,
  };
}

/** Distinct values of a filterable dimension inside the viewer's facts (slicer list). */
export function distinctValues(
  facts: readonly FactRow[],
  dimension: string,
  cap: number = QUERY_LIMITS.maxSlicerValues,
  order?: readonly string[],
  compare?: (a: string, b: string) => number
): { values: string[]; truncated: boolean } {
  const set = new Set<string>();
  for (const row of facts) set.add(keyOf(row[dimension] ?? null));
  const values = [...set].sort(orderComparator(order) ?? compare ?? ((a, b) => a.localeCompare(b, 'es')));
  return { values: values.slice(0, cap), truncated: values.length > cap };
}

// ---------------------------------------------------------------------------
// Pivot
// ---------------------------------------------------------------------------

export interface PivotConfig {
  rows: string;
  columns: string | null;
  values: string;
  agg: Aggregation;
}

export interface PivotResult {
  rowDimension: string;
  columnDimension: string | null;
  measure: MeasureRef;
  columnKeys: string[];
  rows: Array<{ key: string; cells: number[]; total: number }>;
  columnTotals: number[];
  grandTotal: number;
  hiddenRows: number;
  hiddenColumns: number;
}

export function validatePivotConfig(model: SourceModel, input: Partial<PivotConfig>): PivotConfig {
  const rows = String(input.rows ?? '');
  const columns = input.columns ? String(input.columns) : null;
  const values = String(input.values ?? '');
  const rowDim = findDimension(model, rows);
  if (!rowDim || !rowDim.groupable) bad(`pivot rows: dimension not allowed: ${rows.slice(0, 40)}`);
  if (columns !== null) {
    const colDim = findDimension(model, columns);
    if (!colDim || !colDim.groupable) bad(`pivot columns: dimension not allowed: ${columns.slice(0, 40)}`);
    if (columns === rows) bad('pivot rows and columns must differ');
  }
  const measure = findMeasure(model, values);
  if (!measure) bad(`pivot values: measure not allowed: ${values.slice(0, 40)}`);
  const agg = (input.agg ?? measure.defaultAggregation) as Aggregation;
  if (!measure.aggregations.includes(agg)) bad(`aggregation not allowed for ${measure.key}`);
  return { rows: rowDim.key, columns, values: measure.key, agg };
}

/**
 * Pivot with row/column subtotals and a grand total (pure). Totals are
 * aggregated from the facts (not by adding cells), so avg/min/max/count are exact.
 */
export function pivot(
  model: SourceModel,
  facts: readonly FactRow[],
  config: PivotConfig,
  filters: readonly DimensionFilter[],
  dateRange: DateRangeValue | null,
  maxRows: number
): PivotResult {
  const measure = findMeasure(model, config.values)!;
  const filtered = applyFilters(facts, filters, dateRange, model.dateDimension);
  const keep = config.agg === 'median';
  const cellAccs = new Map<string, Map<string, Accumulator>>();
  const rowAccs = new Map<string, Accumulator>();
  const colAccs = new Map<string, Accumulator>();
  const grand = newAcc(keep);
  for (const row of filtered) {
    const r = keyOf(row[config.rows] ?? null);
    const c = config.columns ? keyOf(row[config.columns] ?? null) : '';
    let line = cellAccs.get(r);
    if (!line) cellAccs.set(r, (line = new Map()));
    let acc = line.get(c);
    if (!acc) line.set(c, (acc = newAcc(keep)));
    addTo(acc, row, measure);
    let ra = rowAccs.get(r);
    if (!ra) rowAccs.set(r, (ra = newAcc(keep)));
    addTo(ra, row, measure);
    let ca = colAccs.get(c);
    if (!ca) colAccs.set(c, (ca = newAcc(keep)));
    addTo(ca, row, measure);
    addTo(grand, row, measure);
  }
  const value = (a: Accumulator | undefined) => finish(a ?? newAcc(), config.agg, measure);
  const colChrono = config.columns ? sortKeysFor(model, config.columns) === 'chrono' : true;
  const colTime = chronoOrder(model, config.columns) ?? ((a: string, b: string) => a.localeCompare(b));
  const colOrder = declaredOrder(model, config.columns);
  let columnKeys = [...colAccs.keys()];
  columnKeys.sort((a, b) => (colOrder ? colOrder(a, b) : colChrono ? colTime(a, b) : compareValues(value(colAccs.get(a)), value(colAccs.get(b)), 1)));
  const hiddenColumns = Math.max(0, columnKeys.length - QUERY_LIMITS.maxPivotColumns);
  columnKeys = columnKeys.slice(0, QUERY_LIMITS.maxPivotColumns);
  const rowChrono = sortKeysFor(model, config.rows) === 'chrono';
  const rowTime = chronoOrder(model, config.rows) ?? ((a: string, b: string) => a.localeCompare(b));
  const rowOrder = declaredOrder(model, config.rows);
  let rowKeys = [...rowAccs.keys()];
  rowKeys.sort((a, b) => (rowOrder ? rowOrder(a, b) : rowChrono ? rowTime(a, b) : compareValues(value(rowAccs.get(a)), value(rowAccs.get(b)), 1)));
  const hiddenRows = Math.max(0, rowKeys.length - maxRows);
  rowKeys = rowKeys.slice(0, maxRows);
  return {
    rowDimension: config.rows,
    columnDimension: config.columns,
    measure: { key: measure.key, agg: config.agg },
    columnKeys,
    rows: rowKeys.map((r) => ({
      key: r,
      cells: columnKeys.map((c) => value(cellAccs.get(r)?.get(c))),
      total: value(rowAccs.get(r)),
    })),
    columnTotals: columnKeys.map((c) => value(colAccs.get(c))),
    grandTotal: value(grand),
    hiddenRows,
    hiddenColumns,
  };
}

// ---------------------------------------------------------------------------
// Drill-down
// ---------------------------------------------------------------------------

export interface DrillState {
  hierarchy: HierarchyDecl;
  /** Values chosen so far, one per level (path.length = current depth). */
  path: string[];
  /** Dimension shown at the current depth. */
  level: string;
  /** Filters implied by the path. */
  filters: DimensionFilter[];
  /** true when the current level is the last one (clicks do not drill further). */
  atLeaf: boolean;
}

/** Validates a drill path against a hierarchy and returns the level to show. */
export function drillState(model: SourceModel, hierarchyKey: string, path: readonly string[]): DrillState {
  const hierarchy = model.hierarchies.find((h) => h.key === hierarchyKey);
  if (!hierarchy) bad(`unknown hierarchy: ${String(hierarchyKey).slice(0, 40)}`);
  if (path.length > Math.min(QUERY_LIMITS.maxDrillDepth, hierarchy.levels.length - 1)) bad('drill path too deep');
  for (const v of path) if (typeof v !== 'string' || v.length > QUERY_LIMITS.maxValueChars) bad('invalid drill value');
  const filters = path.map((v, i) => ({ dimension: hierarchy.levels[i], values: [v] }));
  const level = hierarchy.levels[path.length];
  return { hierarchy, path: [...path], level, filters, atLeaf: path.length === hierarchy.levels.length - 1 };
}
