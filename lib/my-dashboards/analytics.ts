/**
 * Block analytics of "Mis tableros" that are not time intelligence (pure: the facts arrive
 * already loaded). Generic for EVERY model source; a page asks for them with block params:
 *
 *   measures: "m[:agg],m:pct,cumulative_pct"   several series (SourceChart) or columns (SourceTable)
 *       m          a declared measure with its default aggregation
 *       m:agg      the measure with that aggregation (sum, avg, count, min, max, median)
 *       m:pct      share of the total of all groups, in % (sum or count measures)
 *       cumulative_pct   running share of the FIRST token over the groups shown, in % (Pareto line)
 *     With SourceChart type "combo" the LAST series is a line on a secondary right axis.
 *
 *   top: "5,10,20,50"   concentration: share of the total held by the N largest groups of `groupBy`
 *       SourceChart: one bar per tier ("Top 5", "Top 10", …); SourceStat: one tier, e.g. top: 5.
 *
 * Both are validated against the declared model (checkAnalyticsParams) when a page is saved
 * and again when it is opened. The MCP mirrors the rules (mcp/src/tools/dashboardsPolicy.ts).
 */
import { z } from 'zod';
import { aggregate, findDimension, findMeasure, type Aggregation, type DataQuery, type FactRow, type MeasureDecl, type SourceModel } from './model';

export const MAX_MEASURE_TOKENS = 6;
export const MAX_TOP_TIERS = 6;
export const MAX_TOP_N = 500;
export const CUMULATIVE_PCT = 'cumulative_pct';

const MEASURE_KEY = /^[a-z][a-z0-9_]{0,31}$/;
const TOKEN_SUFFIXES = ['sum', 'avg', 'count', 'min', 'max', 'median', 'pct'];
/** "cumulative_pct", "m" or "m:agg|pct" (checked without a nested-quantifier regex). */
const TOKEN = {
  test(t: string): boolean {
    if (t === 'cumulative_pct') return true;
    const parts = t.split(':');
    return parts.length <= 2 && MEASURE_KEY.test(parts[0] ?? '') && (parts.length === 1 || TOKEN_SUFFIXES.includes(parts[1] ?? ''));
  },
};
const MEASURES_PARAM = /^[a-z0-9_:,]{1,100}$/;
const TOP_PARAM = /^[0-9,]{1,23}$/;

/** Block params shared by every model source schema (spread next to the time params). */
export const analyticsParamsShape = {
  measures: z.string().max(100).regex(MEASURES_PARAM).optional(),
  top: z.union([z.number().int().min(1).max(MAX_TOP_N), z.string().max(30).regex(TOP_PARAM)]).optional(),
};

export const ANALYTICS_PARAMS_HELP =
  'Several measures (SourceChart bar/barH/line/area/combo, SourceTable): measures: "m[:agg],m:pct,cumulative_pct" (agg sum|avg|count|min|max|median; m:pct = share of the total in %; cumulative_pct = running % of the first measure, e.g. a Pareto {groupBy: "supplier", measures: "net_amount:pct,cumulative_pct", limit: 50} with type "combo": the last series is a line on the right axis). Concentration: top: "5,10,20,50" with groupBy (SourceChart: one bar per tier) or top: 5 (SourceStat): % of the total held by the N largest groups.';

export type MeasureToken = { kind: 'measure'; key: string; agg: Aggregation | null; pct: boolean } | { kind: 'cumulative' };

export function parseMeasureTokens(text: string): MeasureToken[] {
  return text
    .split(',')
    .map((t) => t.trim())
    .filter(Boolean)
    .map((t) => {
      if (t === CUMULATIVE_PCT) return { kind: 'cumulative' } as const;
      const [key, suffix] = t.split(':');
      return { kind: 'measure', key, agg: suffix && suffix !== 'pct' ? (suffix as Aggregation) : null, pct: suffix === 'pct' } as const;
    });
}

export function parseTopTiers(value: unknown): number[] {
  if (typeof value === 'number') return [value];
  if (typeof value !== 'string') return [];
  return value
    .split(',')
    .map((x) => Number(x.trim()))
    .filter((n) => Number.isInteger(n) && n >= 1 && n <= MAX_TOP_N);
}

const ADDITIVE: readonly Aggregation[] = ['sum', 'count'];

/** Rules of `measures` / `top` for one block; view undefined = not known yet. Error text or null. */
export function checkAnalyticsParams(model: SourceModel | undefined, params: Record<string, unknown>, view?: string): string | null {
  const hasMeasures = params.measures !== undefined;
  const hasTop = params.top !== undefined;
  if (!hasMeasures && !hasTop) return null;
  if (!model) return 'measures and top need an interactive source';
  if (hasMeasures && hasTop) return 'use measures or top, not both';
  if (params.drill !== undefined || params.series !== undefined || params.compare !== undefined || params.calc !== undefined) {
    return 'measures and top cannot be combined with drill, series, compare or calc';
  }
  if (hasMeasures) {
    if (view === 'stat' || view === 'pivot') return 'measures applies to SourceChart and SourceTable';
    const raw = String(params.measures).split(',').map((t) => t.trim());
    if (raw.length > MAX_MEASURE_TOKENS || raw.some((t) => !TOKEN.test(t))) return 'invalid measures';
    const tokens = parseMeasureTokens(String(params.measures));
    if (tokens[0]?.kind !== 'measure') return 'measures must start with a measure';
    for (const t of tokens) {
      if (t.kind === 'cumulative') {
        if (view === 'table') return 'cumulative_pct applies to SourceChart';
        continue;
      }
      const m = findMeasure(model, t.key);
      if (!m) return `unknown measure: ${t.key}`;
      const agg = t.agg ?? m.defaultAggregation;
      if (!m.aggregations.includes(agg)) return `aggregation not allowed for ${m.key}`;
      if (t.pct && !ADDITIVE.includes(m.defaultAggregation)) return `${m.key}:pct needs a sum or count measure`;
    }
    const first = tokens[0] as Extract<MeasureToken, { kind: 'measure' }>;
    const firstMeasure = findMeasure(model, first.key)!;
    if (tokens.some((t) => t.kind === 'cumulative') && !ADDITIVE.includes(first.agg ?? firstMeasure.defaultAggregation)) {
      return 'cumulative_pct needs a first measure with sum or count';
    }
    if (params.groupBy === undefined) return 'measures needs groupBy';
  }
  if (hasTop) {
    if (view === 'table' || view === 'pivot') return 'top applies to SourceChart and SourceStat';
    const tiers = parseTopTiers(params.top);
    if (tiers.length === 0 || tiers.length > MAX_TOP_TIERS) return 'invalid top';
    if (view === 'stat' && tiers.length !== 1) return 'a SourceStat takes one top tier';
    const dim = typeof params.groupBy === 'string' ? findDimension(model, params.groupBy) : undefined;
    if (!dim?.groupable) return 'top needs groupBy on a groupable dimension';
    const m = findMeasure(model, String(params.measure ?? model.measures[0]?.key ?? ''));
    const agg = (params.agg as Aggregation | undefined) ?? m?.defaultAggregation;
    if (!m || !agg || !ADDITIVE.includes(agg)) return 'top needs a sum or count measure';
  }
  if (params.groupBy !== undefined) {
    const dim = findDimension(model, String(params.groupBy));
    if (!dim?.groupable) return 'groupBy dimension not allowed';
  }
  return null;
}

/** Chart combo: needs `measures` with at least two series (bars + line). */
export function comboError(params: Record<string, unknown>): string | null {
  if (typeof params.measures !== 'string' || parseMeasureTokens(params.measures).length < 2) {
    return 'a combo chart needs measures with at least two series (the last one is the line)';
  }
  return null;
}

const pct = (part: number, total: number) => (total ? Math.round((part / total) * 1000) / 10 : 0);

export interface MeasureSeries {
  name: string;
  /** 'percent' for m:pct and cumulative_pct. */
  format: MeasureDecl['format'];
  agg: Aggregation;
  values: number[];
}

export interface MultiMeasureResult {
  keys: string[];
  series: MeasureSeries[];
  hiddenRows: number;
}

const AGG_LABEL: Record<Aggregation, string> = { sum: 'suma', avg: 'promedio', count: 'conteo', min: 'mínimo', max: 'máximo', median: 'mediana' };

function seriesName(m: MeasureDecl, agg: Aggregation, isPct: boolean): string {
  if (isPct) return `% de ${m.label}`;
  return agg === m.defaultAggregation ? m.label : `${m.label} (${AGG_LABEL[agg]})`;
}

/**
 * Groups the facts by one dimension and computes every token. Groups sort like any block
 * (chronological dimensions ascending, others by the first measure); `limit` keeps the top
 * groups while m:pct and cumulative_pct keep the total of ALL groups as their base.
 */
export function multiMeasure(model: SourceModel, facts: readonly FactRow[], base: Omit<DataQuery, 'measures'>, text: string): MultiMeasureResult {
  const tokens = parseMeasureTokens(text);
  const measureTokens = tokens.filter((t): t is Extract<MeasureToken, { kind: 'measure' }> => t.kind === 'measure');
  const refs = measureTokens.map((t) => {
    const m = findMeasure(model, t.key)!;
    return { key: m.key, agg: t.agg ?? m.defaultAggregation };
  });
  const result = aggregate(model, facts, { ...base, measures: refs });
  const keys = result.rows.map((r) => r.keys[0]);
  const series: MeasureSeries[] = [];
  let mi = 0;
  for (const t of tokens) {
    if (t.kind === 'cumulative') {
      const total = result.totals[0] ?? 0;
      let run = 0;
      series.push({ name: '% acumulado', format: 'percent', agg: 'sum', values: result.rows.map((r) => ((run += r.values[0] ?? 0), pct(run, total))) });
      continue;
    }
    const i = mi++;
    const m = findMeasure(model, t.key)!;
    const agg = refs[i].agg;
    const raw = result.rows.map((r) => r.values[i] ?? 0);
    series.push({
      name: seriesName(m, agg, t.pct),
      format: t.pct ? 'percent' : agg === 'count' ? 'count' : m.format,
      agg,
      values: t.pct ? raw.map((v) => pct(v, result.totals[i] ?? 0)) : m.format === 'money' && agg !== 'count' ? raw.map(Math.round) : raw,
    });
  }
  return { keys, series, hiddenRows: result.hiddenRows };
}

export interface ConcentrationResult {
  tiers: number[];
  labels: string[];
  /** Share of the total (%) held by the N largest groups. */
  values: number[];
  groups: number;
}

/** Share of the total held by the N largest groups of a dimension (pure). */
export function concentration(model: SourceModel, facts: readonly FactRow[], base: Omit<DataQuery, 'measures' | 'groupBy' | 'limit'>, groupBy: string, measure: { key: string; agg: Aggregation }, tiers: readonly number[]): ConcentrationResult {
  const result = aggregate(model, facts, { ...base, groupBy: [groupBy], measures: [measure], limit: Number.MAX_SAFE_INTEGER, sort: 'desc' });
  const sorted = result.rows.map((r) => r.values[0] ?? 0).sort((a, b) => b - a);
  const total = sorted.reduce((a, b) => a + b, 0);
  const values = tiers.map((n) => pct(sorted.slice(0, n).reduce((a, b) => a + b, 0), total));
  return { tiers: [...tiers], labels: tiers.map((n) => `Top ${n}`), values, groups: sorted.length };
}
