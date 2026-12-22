/**
 * Design guard of "Mis tableros": what a page costs the FIRST time it loads (nothing stored yet).
 *
 * MIRROR: this file and mcp/src/tools/dashboardLoadCost.ts are the same text, because the MCP
 * server cannot import the app (lib/my-dashboards/__tests__/load-cost.test.ts compares them).
 *
 * SAP answers one company after another, so the cost of a page is the SUM over its sources of
 * companies x months x measured time per month. Blocks of the same source share one read (the
 * longest window); a comparison reads the previous period too. SQL sources take milliseconds and
 * do not count.
 */

export interface LoadStat {
  source: string;
  companyId: number;
  /** Measured milliseconds per month of data (moving average of the real loads). */
  msPerMonth: number;
}

export interface CostNode {
  source: string;
  view: string;
  params: Record<string, string | number | boolean>;
}

/** A source that reads SAP company by company. Any other source is left out of the list. */
export interface CostSource {
  key: string;
  label: string;
  /** Companies the owner would read. */
  companyIds: readonly number[];
  /** Longest window the source reads at once. */
  maxMonths: number;
  /** Window of a detail list or simple count without `months`. */
  listMonths: number;
  /** Dimension a DateRange of the page moves (null = none). */
  dateDimension: string | null;
}

export interface SourceCost {
  source: string;
  label: string;
  companies: number;
  months: number;
  seconds: number;
}

export interface LoadEstimate {
  /** Seconds of a first load, one company after another. */
  seconds: number;
  level: 'ok' | 'warning' | 'heavy';
  sources: SourceCost[];
  /** false when some source has no measured history yet (typical values were used). */
  measured: boolean;
}

export const LOAD_BUDGET = {
  /** Above this the save answers with a warning. */
  warningSeconds: 60,
  /** Above this the page is not saved. */
  maxSeconds: 180,
  /** Per company and month, without history (production, 2026-12-22: 300 s for 528 company-months). */
  typicalMsPerMonth: 600,
  /** Fixed cost of one company of one source (login, names of buyers and groups). */
  baseMsPerCompany: 300,
} as const;

/** Params that make a block interactive (it follows the DateRange); without them it is a list or count. */
const INTERACTIVE_PARAMS = ['groupBy', 'measure', 'agg', 'drill', 'sparkline', 'rows', 'columns', 'values', 'series', 'sort', 'compare', 'calc', 'measures', 'top'];
const INTERACTIVE_MONTHS = 6;

function monthsOf(node: CostNode, source: CostSource, dateRange: { dimension: string; months: number } | null): number {
  const own = typeof node.params.months === 'number' ? node.params.months : null;
  const interactive = node.view === 'pivot' || node.view === 'insights' || INTERACTIVE_PARAMS.some((k) => node.params[k] !== undefined);
  if (!interactive) return Math.min(own ?? source.listMonths, source.maxMonths);
  const window = dateRange && dateRange.dimension === source.dateDimension ? dateRange.months : own ?? INTERACTIVE_MONTHS;
  return Math.min(window, source.maxMonths);
}

export function estimateLoad(
  nodes: readonly CostNode[],
  dateRange: { dimension: string; months: number } | null,
  sources: readonly CostSource[],
  stats: readonly LoadStat[]
): LoadEstimate {
  const rate = new Map(stats.map((s) => [`${s.source}|${s.companyId}`, s.msPerMonth]));
  let measured = true;
  const costs: SourceCost[] = [];
  for (const source of sources) {
    const own = nodes.filter((n) => n.source === source.key);
    if (own.length === 0 || source.companyIds.length === 0) continue;
    const current = Math.max(...own.map((n) => monthsOf(n, source, dateRange)));
    const previous = Math.max(0, ...own.filter((n) => n.params.compare !== undefined).map((n) => monthsOf(n, source, dateRange)));
    const months = current + previous;
    let ms = 0;
    for (const id of source.companyIds) {
      const known = rate.get(`${source.key}|${id}`);
      if (known === undefined) measured = false;
      ms += LOAD_BUDGET.baseMsPerCompany + months * (known ?? LOAD_BUDGET.typicalMsPerMonth);
    }
    costs.push({ source: source.key, label: source.label, companies: source.companyIds.length, months, seconds: Math.round(ms / 1000) });
  }
  costs.sort((a, b) => b.seconds - a.seconds || a.source.localeCompare(b.source));
  const seconds = costs.reduce((a, c) => a + c.seconds, 0);
  const level = seconds > LOAD_BUDGET.maxSeconds ? 'heavy' : seconds > LOAD_BUDGET.warningSeconds ? 'warning' : 'ok';
  return { seconds, level, sources: costs, measured };
}

/** "45 segundos", "3 minutos". */
export function durationText(seconds: number): string {
  if (seconds < 90) return `${Math.max(1, Math.round(seconds))} ${Math.round(seconds) === 1 ? 'segundo' : 'segundos'}`;
  return `${Math.round(seconds / 60)} minutos`;
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** Explanation for the person or the agent (Spanish); null when the page is light. */
export function loadAdvice(estimate: LoadEstimate): string | null {
  if (estimate.level === 'ok') return null;
  const top = estimate.sources
    .slice(0, 3)
    .map((s) => `${s.label} (${plural(s.companies, 'empresa', 'empresas')} × ${plural(s.months, 'mes', 'meses')}: ${durationText(s.seconds)})`)
    .join('; ');
  const longest = Math.max(...estimate.sources.map((s) => s.months));
  const goal = estimate.level === 'heavy' ? LOAD_BUDGET.maxSeconds : LOAD_BUDGET.warningSeconds;
  // Longest period that fits when every source is cut to it.
  let fit = longest;
  while (fit > 1 && estimate.sources.reduce((t, s) => t + (s.seconds * Math.min(fit, s.months)) / s.months, 0) > goal) fit -= 1;
  const advice = [
    longest > 1 && fit < longest ? `use un período de ${plural(fit, 'mes', 'meses')} (en las tablas de detalle escriba months: ${fit}; sin ese dato leen 12 meses)` : '',
    estimate.sources.length > 1 ? 'quite orígenes de datos o divida el tablero en dos' : '',
  ].filter(Boolean);
  return `La primera carga tardaría unos ${durationText(estimate.seconds)}. Lo que más pesa: ${top}. ${advice.length ? `Para aligerarlo, ${advice.join(', o ')}.` : ''}`.trim();
}
