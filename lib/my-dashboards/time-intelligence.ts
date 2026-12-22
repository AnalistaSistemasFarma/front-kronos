/**
 * Time intelligence of "Mis tableros" (pure: the facts arrive through a loader).
 *
 * Generic for EVERY model source that declares a date dimension (Nicolás Rivera,
 * 2026-12-10): a page asks for it with block params, no source code is needed.
 *
 *   compare: "previous_year"   the same window one year earlier (12 months back)
 *            "previous_period" the window right before, same length in months
 *   calc:    "ytd"             year to date (cumulative from January, resets each year)
 *            "running_total"   cumulative along a month/date axis
 *            "pct_of_total"    share of the total of its period, in %
 *            "variation_pct"   variation vs the compared period, in % (needs compare)
 *
 * Every window is loaded with the SAME viewer-scoped loader as any block (permissions,
 * sensitive columns and row caps do not change); each window keeps the source cap
 * (maxMonths / maxLineMonths) and the oldest date may go back at most
 * `maxLookbackMonths` (default 24).
 */
import { z } from 'zod';
import { formatChartValue } from '../chat/openui/format';
import type { ChartFormat } from '../chat/openui/parse';
import {
  aggregate,
  declaredOrder,
  findDimension,
  findMeasure,
  isMissing,
  MISSING_TEXT,
  monthsSpanned,
  pivot,
  QueryValidationError,
  type Aggregation,
  type DateRangeValue,
  type DimensionDecl,
  type DimensionFilter,
  type FactRow,
  type MeasureDecl,
  type PivotConfig,
  type PivotResult,
  type SourceModel,
} from './model';
import { SourceUserError } from './types';

export const COMPARE_MODES = ['previous_year', 'previous_period'] as const;
export const CALC_MODES = ['ytd', 'running_total', 'pct_of_total', 'variation_pct'] as const;
/** Block params shared by every model source schema (sources/*.ts). */
export const timeParamsShape = {
  compare: z.enum(COMPARE_MODES).optional(),
  calc: z.enum(CALC_MODES).optional(),
};
/** Help of the shared params (paramsHelp of every model source; the MCP repeats it). */
export const TIME_PARAMS_HELP =
  'Time intelligence (any source with a date dimension; SourceChart, SourceStat, PivotTable): compare: "previous_year" | "previous_period" (chart: two series, labels Ene-Dic for previous_year by month, Excel export adds "Variación %"; stat: previous value and variation in the hint; PivotTable without columns: the periods as columns and "Variación %" as total); calc: "ytd" (chart with groupBy "month", or stat) | "running_total" (chart groupBy or pivot rows on month/date) | "pct_of_total" | "variation_pct" (needs compare); ytd, running_total and pct_of_total need a sum or count measure; not with drill or series; each period keeps the source month cap and the oldest date is at most 24 months back.';
export type CompareMode = (typeof COMPARE_MODES)[number];
export type CalcMode = (typeof CALC_MODES)[number];
export const DEFAULT_LOOKBACK_MONTHS = 24;

export interface TimeSpec {
  compare: CompareMode | null;
  calc: CalcMode | null;
}

export function timeSpecOf(params: Record<string, unknown>): TimeSpec | null {
  const compare = (COMPARE_MODES as readonly unknown[]).includes(params.compare) ? (params.compare as CompareMode) : null;
  const calc = (CALC_MODES as readonly unknown[]).includes(params.calc) ? (params.calc as CalcMode) : null;
  return compare || calc ? { compare, calc } : null;
}

const isChrono = (d: DimensionDecl | undefined) => d?.kind === 'month' || d?.kind === 'date';
const ADDITIVE: readonly Aggregation[] = ['sum', 'count'];

/**
 * Rules of compare / calc for one block (used by checkSourceParams on save and render; the MCP
 * mirrors them). View undefined = not known yet (static resolver): only the view-free rules apply.
 */
export function checkTimeParams(model: SourceModel | undefined, params: Record<string, unknown>, view?: string): string | null {
  if (params.compare === undefined && params.calc === undefined) return null;
  if (params.compare !== undefined && !(COMPARE_MODES as readonly unknown[]).includes(params.compare)) return 'invalid compare';
  if (params.calc !== undefined && !(CALC_MODES as readonly unknown[]).includes(params.calc)) return 'invalid calc';
  if (!model?.dateDimension) return 'compare and calc need a source with a date dimension';
  if (view === 'table') return 'compare and calc apply to SourceChart, SourceStat and PivotTable';
  if (params.drill !== undefined || params.series !== undefined) return 'compare and calc cannot be combined with drill or series';
  const calc = params.calc as CalcMode | undefined;
  if (calc === 'variation_pct' && params.compare === undefined) return 'calc variation_pct needs compare';
  const measureKey = String((view === 'pivot' ? params.values : params.measure) ?? params.measure ?? params.values ?? model.measures[0]?.key ?? '');
  const measure = findMeasure(model, measureKey);
  const agg = (params.agg as Aggregation | undefined) ?? measure?.defaultAggregation;
  if ((calc === 'ytd' || calc === 'running_total' || calc === 'pct_of_total') && (!agg || !ADDITIVE.includes(agg))) {
    return `calc ${calc} needs a sum or count measure`;
  }
  const axis = findDimension(model, String((view === 'pivot' ? params.rows : params.groupBy) ?? ''));
  if (calc === 'running_total') {
    if (view === 'stat') return 'calc running_total needs a month or date axis (SourceChart or PivotTable)';
    if (view && !isChrono(axis)) return 'calc running_total needs groupBy (or pivot rows) on a month or date dimension';
  }
  if (calc === 'ytd') {
    if (view === 'pivot') return 'calc ytd applies to SourceChart and SourceStat';
    if (view === 'chart' && axis?.kind !== 'month') return 'calc ytd on a chart needs groupBy on the month dimension';
  }
  if (view === 'pivot' && params.compare !== undefined && params.columns !== undefined) return 'a compared PivotTable takes no columns (the periods are the columns)';
  return null;
}

// ---------------------------------------------------------------------------
// Dates and windows
// ---------------------------------------------------------------------------

/** YYYY-MM-DD moved `n` months (negative = back); the day is clamped (Mar 31 − 1 month = Feb 28/29). */
export function shiftDate(date: string, n: number): string {
  const [y, m, d] = date.split('-').map(Number);
  const first = new Date(Date.UTC(y, m - 1 + n, 1));
  const last = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate();
  return `${first.toISOString().slice(0, 8)}${String(Math.min(d, last)).padStart(2, '0')}`;
}

/** YYYY-MM moved `n` months. */
export function shiftMonth(month: string, n: number): string {
  return shiftDate(`${month}-01`, n).slice(0, 7);
}

/** Months between the window and the compared one. */
export function compareOffset(mode: CompareMode, range: DateRangeValue): number {
  return mode === 'previous_year' ? 12 : monthsSpanned(range.from, range.to);
}

export function shiftRange(range: DateRangeValue, months: number): DateRangeValue {
  return { from: shiftDate(range.from, -months), to: shiftDate(range.to, -months) };
}

/** Key of the compared period that lines up with `key` (month/date move; other keys stay). */
export function alignedKey(dim: DimensionDecl | undefined, key: string, months: number): string {
  if (dim?.kind === 'month' && /^\d{4}-\d{2}$/.test(key)) return shiftMonth(key, -months);
  if (dim?.kind === 'date' && /^\d{4}-\d{2}-\d{2}$/.test(key)) return shiftDate(key, -months);
  return key;
}

/** Months (YYYY-MM) touched by a window, in order. */
export function windowMonths(range: DateRangeValue): string[] {
  const out: string[] = [];
  for (let m = range.from.slice(0, 7); m <= range.to.slice(0, 7); m = shiftMonth(m, 1)) out.push(m);
  return out;
}

const yearStart = (date: string) => `${date.slice(0, 4)}-01-01`;
const MONTH_ABBR = ['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic'];

/** "Ene" … "Dic" for YYYY-MM. */
export function monthLabel(month: string): string {
  return MONTH_ABBR[Number(month.slice(5, 7)) - 1] ?? month;
}

/** Series name of a window: "2026", "2025–2026" across years, or "Período actual/anterior". */
export function periodName(mode: CompareMode, range: DateRangeValue, current: boolean): string {
  if (mode === 'previous_period') return current ? 'Período actual' : 'Período anterior';
  const a = range.from.slice(0, 4);
  const b = range.to.slice(0, 4);
  return a === b ? a : `${a}–${b}`;
}

/** % variation of current vs previous (1 decimal); null when previous is 0. */
export function variationPct(current: number, previous: number): number | null {
  if (!previous || !Number.isFinite(current)) return null;
  return Math.round(((current - previous) / Math.abs(previous)) * 1000) / 10;
}

const pct = (part: number, total: number) => (total ? Math.round((part / total) * 1000) / 10 : 0);

function cumulative(keys: readonly string[], values: readonly number[], resetByYear: boolean): number[] {
  let run = 0;
  let year = '';
  return values.map((v, i) => {
    const y = keys[i].slice(0, 4);
    if (resetByYear && y !== year) run = 0;
    year = y;
    run += v;
    return run;
  });
}

// ---------------------------------------------------------------------------
// Block resolution
// ---------------------------------------------------------------------------

export interface TimeBlockInput {
  model: SourceModel;
  view: 'chart' | 'stat' | 'pivot';
  time: TimeSpec;
  measure: MeasureDecl;
  agg: Aggregation;
  /** All filters of the block (slicers, cross-filters, block fixed filters, drill). */
  filters: DimensionFilter[];
  /** Same without the block fixed filters: the base of a stat pct_of_total. */
  baseFilters: DimensionFilter[];
  /** Current window (DateRange in effect, or the block months). */
  range: DateRangeValue;
  today: Date;
  /** Max months of one loaded window (source cap) and of the oldest date. */
  maxWindowMonths: number;
  maxLookbackMonths: number;
  groupBy?: string;
  limit?: number;
  sort?: 'asc' | 'desc';
  pivotConfig?: PivotConfig;
  maxRows?: number;
  /** Viewer-scoped facts of a window (same loader, cache and audit as any block). */
  load(range: DateRangeValue): Promise<FactRow[]>;
}

export type TimeBlockResult =
  | {
      kind: 'chart';
      keys: string[];
      labels: string[];
      series: Array<{ name: string; values: number[] }>;
      format?: ChartFormat;
      percent: boolean;
      export: { columns: Array<{ label: string; percent: boolean }>; rows: Array<Array<string | number | null>> };
    }
  | { kind: 'stat'; value: number; text: string; hint?: string; trend?: 'up' | 'down' | 'flat'; percent: boolean }
  | {
      kind: 'pivot';
      result: PivotResult;
      columnLabel: string | null;
      percent: boolean;
      totalLabel?: string;
      totalPercent?: boolean;
    };

const PCT_FORMAT: ChartFormat = { decimals: 1, unit: '%' };

export function formatTimeValue(value: number, measure: MeasureDecl, agg: Aggregation, percent: boolean): string {
  if (isMissing(value)) return MISSING_TEXT;
  if (percent) return formatChartValue(value, PCT_FORMAT);
  if (measure.format === 'money' && agg !== 'count') return formatChartValue(Math.round(value), { currency: true });
  if (measure.format === 'percent' && agg !== 'count') return formatChartValue(value, PCT_FORMAT);
  return formatChartValue(value, { decimals: agg === 'avg' || agg === 'median' ? 1 : 0 });
}

export async function resolveTimeBlock(input: TimeBlockInput): Promise<TimeBlockResult> {
  const { model, time, measure, agg } = input;
  const today = input.today.toISOString().slice(0, 10);
  const loaded = new Map<string, Promise<FactRow[]>>();
  const load = (r: DateRangeValue): Promise<FactRow[]> => {
    if (monthsSpanned(r.from, r.to) > input.maxWindowMonths) {
      throw new SourceUserError(`Cada período puede ser de máximo ${input.maxWindowMonths} meses. Acorte las fechas.`, 422);
    }
    if (monthsSpanned(r.from, today) > input.maxLookbackMonths) {
      throw new SourceUserError(`La comparación puede mirar hasta ${input.maxLookbackMonths} meses atrás. Acorte las fechas.`, 422);
    }
    const key = `${r.from}|${r.to}`;
    let p = loaded.get(key);
    if (!p) loaded.set(key, (p = input.load(r)));
    return p;
  };
  const offset = time.compare ? compareOffset(time.compare, input.range) : 0;
  const prevRange = time.compare ? shiftRange(input.range, offset) : null;
  const measures = [{ key: measure.key, agg }];
  const percent = time.calc === 'pct_of_total' || time.calc === 'variation_pct';

  const grouped = async (dim: string, r: DateRangeValue, filters = input.filters): Promise<Map<string, number>> => {
    const facts = await load(r);
    const res = aggregate(model, facts, { groupBy: [dim], measures, filters, dateRange: r, limit: Number.MAX_SAFE_INTEGER });
    return new Map(res.rows.map((x) => [x.keys[0], x.values[0]]));
  };
  const total = async (r: DateRangeValue, filters = input.filters): Promise<number> => {
    const facts = await load(r);
    return aggregate(model, facts, { groupBy: [], measures, filters, dateRange: r, limit: 1 }).totals[0] ?? 0;
  };

  if (input.view === 'stat') {
    const statRange = (r: DateRangeValue) => (time.calc === 'ytd' ? { from: yearStart(r.to), to: r.to } : r);
    const valueOf = async (r: DateRangeValue) => {
      const v = await total(statRange(r));
      return time.calc === 'pct_of_total' ? pct(v, await total(statRange(r), input.baseFilters)) : v;
    };
    const cur = await valueOf(input.range);
    if (!time.compare || !prevRange) {
      return { kind: 'stat', value: cur, text: formatTimeValue(cur, measure, agg, percent), percent };
    }
    const prev = await valueOf(prevRange);
    const variation = time.calc === 'pct_of_total' ? Math.round((cur - prev) * 10) / 10 : variationPct(cur, prev);
    const trend = cur > prev ? 'up' : cur < prev ? 'down' : 'flat';
    if (time.calc === 'variation_pct') {
      return {
        kind: 'stat',
        value: variation ?? 0,
        text: variation === null ? 'Sin base' : `${variation > 0 ? '+' : ''}${formatChartValue(variation, PCT_FORMAT)}`,
        hint: `${periodName(time.compare, prevRange, false)}: ${formatTimeValue(prev, measure, agg, false)}`,
        trend,
        percent: true,
      };
    }
    const varText = variation === null ? '' : ` (${variation > 0 ? '+' : ''}${formatChartValue(variation, time.calc === 'pct_of_total' ? { decimals: 1, unit: 'pp' } : PCT_FORMAT)})`;
    return {
      kind: 'stat',
      value: cur,
      text: formatTimeValue(cur, measure, agg, percent),
      hint: `${periodName(time.compare, prevRange, false)}: ${formatTimeValue(prev, measure, agg, percent)}${varText}`,
      trend,
      percent,
    };
  }

  if (input.view === 'pivot') {
    const config = input.pivotConfig!;
    const rowDim = findDimension(model, config.rows);
    const maxRows = input.maxRows ?? 50;
    if (time.compare && prevRange) {
      const cur = pivot(model, await load(input.range), { ...config, columns: null }, input.filters, input.range, Number.MAX_SAFE_INTEGER);
      const prev = pivot(model, await load(prevRange), { ...config, columns: null }, input.filters, prevRange, Number.MAX_SAFE_INTEGER);
      const prevBy = new Map(prev.rows.map((r) => [r.key, r.total]));
      let keys = rowDim?.kind === 'month' ? windowMonths(input.range) : cur.rows.map((r) => r.key);
      const curBy = new Map(cur.rows.map((r) => [r.key, r.total]));
      const hiddenRows = Math.max(0, keys.length - maxRows);
      keys = keys.slice(0, maxRows);
      const rows = keys.map((k) => {
        const a = curBy.get(k) ?? 0;
        const b = prevBy.get(alignedKey(rowDim, k, offset)) ?? 0;
        return { key: k, cells: [a, b], total: variationPct(a, b) ?? 0 };
      });
      return {
        kind: 'pivot',
        columnLabel: 'Período',
        percent: false,
        totalLabel: 'Variación %',
        totalPercent: true,
        result: {
          rowDimension: config.rows,
          columnDimension: null,
          measure: { key: measure.key, agg },
          columnKeys: [periodName(time.compare, input.range, true), periodName(time.compare, prevRange, false)],
          rows,
          columnTotals: [cur.grandTotal, prev.grandTotal],
          grandTotal: variationPct(cur.grandTotal, prev.grandTotal) ?? 0,
          hiddenRows,
          hiddenColumns: 0,
        },
      };
    }
    const res = pivot(model, await load(input.range), config, input.filters, input.range, maxRows);
    if (time.calc === 'pct_of_total') {
      const g = res.grandTotal;
      return {
        kind: 'pivot',
        columnLabel: null,
        percent: true,
        result: {
          ...res,
          rows: res.rows.map((r) => ({ ...r, cells: r.cells.map((c) => pct(c, g)), total: pct(r.total, g) })),
          columnTotals: res.columnTotals.map((c) => pct(c, g)),
          grandTotal: g ? 100 : 0,
        },
      };
    }
    // running_total down the (chronological) rows
    const run = res.columnKeys.map(() => 0);
    let runTotal = 0;
    return {
      kind: 'pivot',
      columnLabel: null,
      percent: false,
      result: {
        ...res,
        rows: res.rows.map((r) => {
          runTotal += r.total;
          return { ...r, cells: r.cells.map((c, i) => (run[i] += c)), total: runTotal };
        }),
      },
    };
  }

  // chart
  const dimKey = input.groupBy ?? model.dimensions.find((d) => d.groupable)!.key;
  const dim = findDimension(model, dimKey);
  if (!dim?.groupable) throw new QueryValidationError(`dimension not groupable: ${dimKey}`);
  const seriesOf = async (r: DateRangeValue): Promise<{ map: Map<string, number>; total: number }> => {
    if (time.calc === 'ytd') {
      const from = yearStart(r.from);
      const map = await grouped(dimKey, { from, to: r.to });
      const months = windowMonths({ from, to: r.to });
      const acc = cumulative(months, months.map((m) => map.get(m) ?? 0), true);
      return { map: new Map(months.map((m, i) => [m, acc[i]])), total: 0 };
    }
    const map = await grouped(dimKey, r);
    return { map, total: [...map.values()].reduce((a, b) => a + b, 0) };
  };
  const cur = await seriesOf(input.range);
  let keys: string[];
  if (dim.kind === 'month') keys = windowMonths(input.range);
  else if (dim.kind === 'date') keys = [...cur.map.keys()].filter((k) => k >= input.range.from && k <= input.range.to).sort();
  else {
    const order = declaredOrder(model, dimKey);
    const dir = input.sort === 'asc' ? -1 : 1;
    keys = [...cur.map.keys()].sort(order ?? ((a, b) => dir * ((cur.map.get(b) ?? 0) - (cur.map.get(a) ?? 0)) || a.localeCompare(b, 'es')));
    keys = keys.slice(0, input.limit ?? 15);
  }
  const shape = (map: Map<string, number>, tot: number, ks: string[]): number[] => {
    const raw = ks.map((k) => map.get(k) ?? 0);
    if (time.calc === 'running_total') return cumulative(ks, raw, false);
    if (time.calc === 'pct_of_total') return raw.map((v) => pct(v, tot));
    return raw;
  };
  const curValues = shape(cur.map, cur.total, keys);
  const labels = time.compare === 'previous_year' && dim.kind === 'month' && keys.length <= 12 ? keys.map(monthLabel) : keys;
  if (!time.compare || !prevRange) {
    const name = time.calc === 'pct_of_total' ? `% de ${measure.label}` : time.calc === 'ytd' ? `${measure.label} (acumulado del año)` : time.calc === 'running_total' ? `${measure.label} (acumulado)` : measure.label;
    return {
      kind: 'chart',
      keys,
      labels,
      series: [{ name, values: curValues }],
      format: percent || measure.format === 'percent' ? PCT_FORMAT : measure.format === 'money' ? { currency: true } : measure.format === 'number' ? { decimals: 0 } : undefined,
      percent,
      export: { columns: [{ label: dim.label, percent: false }, { label: name, percent }], rows: keys.map((k, i) => [k, curValues[i]]) },
    };
  }
  const prev = await seriesOf(prevRange);
  const prevKeys = keys.map((k) => alignedKey(dim, k, offset));
  const prevValues = shape(prev.map, prev.total, prevKeys);
  const curName = periodName(time.compare, input.range, true);
  const prevName = periodName(time.compare, prevRange, false);
  const variations = keys.map((_, i) => variationPct(curValues[i], prevValues[i]));
  const series =
    time.calc === 'variation_pct'
      ? [{ name: `Variación % vs ${prevName}`, values: variations.map((v) => v ?? 0) }]
      : [
          { name: curName, values: curValues },
          { name: prevName, values: prevValues },
        ];
  return {
    kind: 'chart',
    keys,
    labels,
    series,
    format: percent || measure.format === 'percent' ? PCT_FORMAT : measure.format === 'money' ? { currency: true } : measure.format === 'number' ? { decimals: 0 } : undefined,
    percent,
    export: {
      columns: [
        { label: dim.label, percent: false },
        { label: curName, percent: time.calc === 'pct_of_total' },
        { label: prevName, percent: time.calc === 'pct_of_total' },
        { label: 'Variación %', percent: true },
      ],
      rows: keys.map((k, i) => [k, curValues[i], prevValues[i], variations[i]]),
    },
  };
}
