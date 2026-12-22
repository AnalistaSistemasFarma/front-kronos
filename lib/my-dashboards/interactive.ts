/**
 * Interactive resolution of a "Mis tableros" page (pure: database, SAP, cache
 * and audit arrive through InteractiveDeps).
 *
 * The browser sends only a STATE: slicer values, cross-filter clicks, a date
 * range, drill paths and pivot layouts. Every part is validated against the
 * model each source declares (./model.ts); the facts are loaded server-side
 * with the VIEWER's identity (parameterized SQL / Service Layer GET) and the
 * blocks are computed from them. A block that fails becomes a notice; the
 * rest of the page still renders.
 *
 * Progressive loading (2026-12-22): with `onEvent` every block is sent as soon as it has something
 * to show and again when more companies arrive (./loading/page-facts.ts). Without it the promise
 * resolves with everything, as before.
 */
import { OPENUI_LIMITS } from '../chat/openui/library';
import type { ChartFormat, ChatUiLeaf } from '../chat/openui/parse';
import { formatChartValue } from '../chat/openui/format';
import type { PageFilterNode, PageNode, PageSourceNode } from './definition';
import { collectFilterNodes, collectSourceNodes } from './definition';
import {
  aggregate,
  applyFilters,
  chronoOrder,
  declaredOrder,
  distinctValues,
  drillState,
  effectiveModel,
  findDimension,
  findMeasure,
  isMissing,
  isValidDate,
  keyOf,
  MISSING_TEXT,
  monthsSpanned,
  needsLineFacts,
  pivot,
  QUERY_LIMITS,
  QueryValidationError,
  validateFilters,
  validatePivotConfig,
  type Aggregation,
  type DataQuery,
  type DateRangeValue,
  type DimensionDecl,
  type DimensionFilter,
  type FactRow,
  type MeasureDecl,
  type PivotConfig,
  type SourceModel,
} from './model';
import { filtersForBlock, type CrossFilter } from './cross-filter';
import { compareOffset, DEFAULT_LOOKBACK_MONTHS, resolveTimeBlock, shiftRange, timeSpecOf, type TimeSpec } from './time-intelligence';
import { concentration, insights, insightSpecs, multiMeasure, parseInsight, parseMeasureTokens, parseTopTiers, type InsightLine } from './analytics';
import { blockSpecKey } from './live';
import type { AuditEvent } from './resolve';
import { resolveSourceNode } from './resolve';
import { salesWindow } from './sources/olp-sales-summary';
import { checkSourceParams, SOURCE_REGISTRY, type FactRequest, type FactSet, type SourceRuntime } from './sources/registry';
import { createPageFacts, PendingFactsError, requestId, type FactGroup, type SourceStatus } from './loading/page-facts';
import type { SliceLoader } from './loading/slice-loader';
import { windowMonths } from './loading/slices';
import { SourceAccessError, SourceUserError, type CatalogEntry, type Viewer } from './types';

// ---------------------------------------------------------------------------
// State sent by the browser
// ---------------------------------------------------------------------------

export interface DashboardState {
  filters: DimensionFilter[];
  crossFilters: CrossFilter[];
  dateRange: DateRangeValue | null;
  /** Block id -> values chosen so far in its hierarchy. */
  drill: Record<string, string[]>;
  /** Block id -> pivot layout chosen by the viewer. */
  pivots: Record<string, Partial<PivotConfig>>;
  /** Skip the short fact cache ("Actualizar"). */
  fresh: boolean;
}

export const EMPTY_STATE: DashboardState = { filters: [], crossFilters: [], dateRange: null, drill: {}, pivots: {}, fresh: false };

const DIM_KEY = /^[a-z][a-z0-9_]{0,31}$/;

function shortText(v: unknown, field: string): string {
  if (typeof v !== 'string' || v.length > QUERY_LIMITS.maxValueChars) throw new QueryValidationError(`invalid ${field}`);
  return v;
}

function dimKey(v: unknown, field: string): string {
  if (typeof v !== 'string' || !DIM_KEY.test(v)) throw new QueryValidationError(`invalid ${field}`);
  return v;
}

/**
 * Shape and size check of the raw state (no field is trusted yet: dimensions,
 * measures and hierarchies are checked against each source model later).
 */
export function parseDashboardState(raw: unknown): DashboardState {
  if (raw === undefined || raw === null) return { ...EMPTY_STATE };
  if (typeof raw !== 'object' || Array.isArray(raw)) throw new QueryValidationError('invalid state');
  const r = raw as Record<string, unknown>;
  const filtersRaw = r.filters ?? [];
  if (!Array.isArray(filtersRaw) || filtersRaw.length > QUERY_LIMITS.maxFilters) throw new QueryValidationError('invalid filters');
  const filters = filtersRaw.map((f) => {
    const o = (f ?? {}) as Record<string, unknown>;
    const values = o.values;
    if (!Array.isArray(values) || values.length === 0 || values.length > QUERY_LIMITS.maxFilterValues) throw new QueryValidationError('invalid filter values');
    return { dimension: dimKey(o.dimension, 'filter dimension'), values: values.map((v) => shortText(v, 'filter value')) };
  });
  const crossRaw = r.crossFilters ?? [];
  if (!Array.isArray(crossRaw) || crossRaw.length > QUERY_LIMITS.maxFilters) throw new QueryValidationError('invalid cross-filters');
  const crossFilters = crossRaw.map((c) => {
    const o = (c ?? {}) as Record<string, unknown>;
    const origin = Number(o.origin);
    if (!Number.isInteger(origin) || origin < 0 || origin > 50) throw new QueryValidationError('invalid cross-filter origin');
    return { dimension: dimKey(o.dimension, 'cross-filter dimension'), value: shortText(o.value, 'cross-filter value'), origin };
  });
  let dateRange: DateRangeValue | null = null;
  if (r.dateRange !== undefined && r.dateRange !== null) {
    const d = r.dateRange as Record<string, unknown>;
    if (!isValidDate(d.from) || !isValidDate(d.to) || d.from > d.to) throw new QueryValidationError('invalid date range');
    dateRange = { from: d.from, to: d.to };
  }
  const drill: Record<string, string[]> = {};
  const drillRaw = (r.drill ?? {}) as Record<string, unknown>;
  if (typeof drillRaw !== 'object' || Array.isArray(drillRaw) || Object.keys(drillRaw).length > 12) throw new QueryValidationError('invalid drill');
  for (const [k, v] of Object.entries(drillRaw)) {
    if (!/^\d{1,2}$/.test(k) || !Array.isArray(v) || v.length > QUERY_LIMITS.maxDrillDepth) throw new QueryValidationError('invalid drill');
    drill[k] = v.map((x) => shortText(x, 'drill value'));
  }
  const pivots: Record<string, Partial<PivotConfig>> = {};
  const pivotsRaw = (r.pivots ?? {}) as Record<string, unknown>;
  if (typeof pivotsRaw !== 'object' || Array.isArray(pivotsRaw) || Object.keys(pivotsRaw).length > 12) throw new QueryValidationError('invalid pivot');
  for (const [k, v] of Object.entries(pivotsRaw)) {
    if (!/^\d{1,2}$/.test(k) || typeof v !== 'object' || v === null) throw new QueryValidationError('invalid pivot');
    const o = v as Record<string, unknown>;
    pivots[k] = {
      ...(o.rows !== undefined ? { rows: dimKey(o.rows, 'pivot rows') } : {}),
      ...(o.columns !== undefined ? { columns: o.columns === null || o.columns === '' ? null : dimKey(o.columns, 'pivot columns') } : {}),
      ...(o.values !== undefined ? { values: dimKey(o.values, 'pivot values') } : {}),
      ...(o.agg !== undefined ? { agg: dimKey(o.agg, 'pivot aggregation') as Aggregation } : {}),
    };
  }
  return { filters, crossFilters, dateRange, drill, pivots, fresh: r.fresh === true };
}

// ---------------------------------------------------------------------------
// Result sent to the browser
// ---------------------------------------------------------------------------

export interface BlockInteraction {
  /** 'filter' = click cross-filters the other blocks; 'drill' = click goes one level down. */
  mode: 'filter' | 'drill';
  dimension: string;
  dimensionLabel: string;
  /** Raw value of each label / row, in display order. */
  keys: string[];
  /** Heatmap: second dimension (the columns); a cell click cross-filters both dimensions. */
  columns?: { dimension: string; dimensionLabel: string; keys: string[] };
}

export interface BlockDrill {
  hierarchy: string;
  hierarchyLabel: string;
  levels: Array<{ key: string; label: string }>;
  path: string[];
}

export interface PivotView {
  rowLabel: string;
  columnLabel: string | null;
  measureLabel: string;
  agg: Aggregation;
  /** 'percent' for pct_of_total; the time-intelligence comparison puts a % variation in the total column. */
  format: MeasureDecl['format'] | 'percent';
  /** Header and format of the total column when it is not a plain total (compare: "Variación %"). */
  totalLabel?: string;
  totalFormat?: 'percent';
  columnKeys: string[];
  rows: Array<{ key: string; cells: number[]; total: number }>;
  columnTotals: number[];
  grandTotal: number;
  hiddenRows: number;
  hiddenColumns: number;
  config: PivotConfig;
  options: {
    dimensions: Array<{ key: string; label: string }>;
    measures: Array<{ key: string; label: string; aggregations: readonly Aggregation[] }>;
  };
}

/** Raw (unformatted) rows of a block, used by the Excel export. */
export interface BlockExport {
  columns: Array<{ label: string; numeric: boolean; format?: MeasureDecl['format'] }>;
  rows: Array<Array<string | number | null>>;
}

export interface ResolvedBlock {
  id: number;
  /** Fingerprint of the block DEFINITION (./live.ts): lets the page highlight what a new version changed. */
  specKey?: string;
  view: PageSourceNode['view'];
  source: string;
  title?: string;
  leaf?: ChatUiLeaf;
  pivot?: PivotView;
  interaction?: BlockInteraction;
  drill?: BlockDrill;
  /** Dimensions of the active filters this block honored / could not apply. */
  applied: string[];
  ignored: string[];
  truncated: boolean;
  export?: BlockExport;
  /** SourceInsights: sentences written from the data (fixed templates). */
  insights?: InsightLine[];
  /** Title of the Section the block belongs to (export groups by it). */
  section?: string;
  /** Data sources (SourceStatus.id) of the block: which companies are loading or failed. */
  groups?: string[];
}

export interface Slicer {
  kind: 'values' | 'date';
  dimension: string;
  label: string;
  values?: string[];
  valuesTruncated?: boolean;
  /** The values did not arrive yet. */
  pending?: boolean;
  /** DateRange: the range in effect and the default window. */
  range?: DateRangeValue;
  maxMonths?: number;
}

/** Layout tree with blocks referenced by id (filters are drawn in the slicer bar). */
export type LayoutNode =
  | { kind: 'stack'; direction: 'row' | 'column'; children: LayoutNode[] }
  | { kind: 'block'; id: number }
  | { kind: 'heading'; title: string; subtitle?: string };

export interface InteractiveResult {
  layout: LayoutNode;
  blocks: ResolvedBlock[];
  slicers: Slicer[];
  /** Oldest load time of the facts used (cache), ISO. */
  refreshedAt: string;
  /** State of every data source, company by company. */
  sources: SourceStatus[];
}

/** What a block is before its data arrives (skeleton). */
export type BlockOutline = Pick<ResolvedBlock, 'id' | 'specKey' | 'view' | 'source' | 'title' | 'section'>;

export type DashboardEvent =
  | { type: 'layout'; layout: LayoutNode; blocks: BlockOutline[]; slicers: Slicer[] }
  | { type: 'sources'; sources: SourceStatus[] }
  | { type: 'block'; block: ResolvedBlock }
  | { type: 'slicers'; slicers: Slicer[] }
  | { type: 'done'; refreshedAt: string };

// ---------------------------------------------------------------------------
// Dependencies
// ---------------------------------------------------------------------------

export interface FactCache {
  get(key: string): { set: FactSet; loadedAt: number } | undefined;
  put(key: string, value: { set: FactSet; loadedAt: number }): void;
}

export interface InteractiveDeps {
  catalog: ReadonlyMap<string, CatalogEntry>;
  allowedKeys: ReadonlySet<string>;
  runtime: SourceRuntime;
  log: (event: AuditEvent) => Promise<void>;
  pageId: number | null;
  cache?: FactCache;
  now?: () => number;
  /** 'export' lifts the display caps up to the catalog max_rows and fills block.export. */
  mode?: 'view' | 'export';
  today?: Date;
  /** Loads the sources company by company, with stored results. Absent = each source whole. */
  slices?: SliceLoader;
  /** Catalog stamp (part of the key of a stored result). */
  stamp?: string;
  /** Progressive loading: receives each part of the page as soon as it is ready. */
  onEvent?: (event: DashboardEvent) => void;
  /** Aborted when the person leaves or changes the filters. */
  signal?: AbortSignal;
}

/** A block is not computed again more often than this while its companies arrive. */
const RECOMPUTE_MS = 2_000;
const STATUS_EVENT_MS = 250;

/** Process-wide short cache of facts (key includes the viewer: facts are never shared between people). */
export function memoryFactCache(ttlMs = 120_000, maxEntries = 40): FactCache {
  const map = new Map<string, { set: FactSet; loadedAt: number }>();
  return {
    get(key) {
      const hit = map.get(key);
      if (!hit) return undefined;
      if (Date.now() - hit.loadedAt > ttlMs) {
        map.delete(key);
        return undefined;
      }
      return hit;
    },
    put(key, value) {
      if (map.size >= maxEntries) map.delete(map.keys().next().value as string);
      map.set(key, value);
    },
  };
}

// ---------------------------------------------------------------------------
// Resolution
// ---------------------------------------------------------------------------

function layoutOf(node: PageNode, counter: { n: number }): LayoutNode | null {
  if (node.kind === 'source') return { kind: 'block', id: counter.n++ };
  if (node.kind === 'heading') return { kind: 'heading', title: node.title, ...(node.subtitle ? { subtitle: node.subtitle } : {}) };
  if (node.kind === 'stack') {
    const children = node.children.map((c) => layoutOf(c, counter)).filter((c): c is LayoutNode => c !== null);
    return children.length ? { kind: 'stack', direction: node.direction, children } : null;
  }
  return null;
}

const DEFAULT_WINDOW_MONTHS = 6;

function measureFormat(m: MeasureDecl | undefined): ChartFormat | undefined {
  if (!m) return undefined;
  if (m.format === 'money') return { currency: true };
  if (m.format === 'number') return { decimals: m.emptyIsMissing ? 1 : 0 };
  if (m.format === 'percent') return { decimals: 1, unit: '%' };
  return undefined;
}

/** Missing aggregates leave an empty cell in the exports. */
const exportValue = (v: number): number | null => (isMissing(v) ? null : v);

function formatMeasure(value: number, m: MeasureDecl | undefined, agg: Aggregation): string {
  if (isMissing(value)) return MISSING_TEXT;
  if (m?.format === 'money' && agg !== 'count') return formatChartValue(Math.round(value), { currency: true });
  if (m?.format === 'percent' && agg !== 'count') return formatChartValue(value, { decimals: 1, unit: '%' });
  if (agg === 'avg' || agg === 'median') return formatChartValue(value, { decimals: 1 });
  return formatChartValue(value, { decimals: 0 });
}

function aggLabel(agg: Aggregation): string {
  return { sum: 'suma', avg: 'promedio', count: 'conteo', min: 'mínimo', max: 'máximo', median: 'mediana' }[agg];
}

function measureTitle(m: MeasureDecl, agg: Aggregation): string {
  return agg === m.defaultAggregation ? m.label : `${m.label} (${aggLabel(agg)})`;
}

interface Plan {
  node: PageSourceNode;
  id: number;
  entry: CatalogEntry;
  model: SourceModel;
  window: DateRangeValue;
  lines: boolean;
  role?: 'any' | 'requester' | 'responsible';
  filters: DimensionFilter[];
  /** Filters without the block fixed ones (base of a stat pct_of_total). */
  baseFilters: DimensionFilter[];
  ignored: string[];
  dateFilter: DateRangeValue | null;
}

function notice(node: PageSourceNode, text: string, tone: 'info' | 'warning' = 'warning'): ChatUiLeaf {
  return { kind: 'notice', tone, title: node.title ?? 'Origen de datos', text };
}

/** The window to load: the DateRange in effect (if the page has one bound to this model) or the block months. */
function windowFor(model: SourceModel, params: Record<string, unknown>, dateFilterNode: PageFilterNode | undefined, state: DashboardState, today: Date): { window: DateRangeValue; dateFilter: DateRangeValue | null } {
  if (dateFilterNode && model.dateDimension === dateFilterNode.dimension) {
    if (state.dateRange) return { window: state.dateRange, dateFilter: state.dateRange };
    const w = salesWindow(dateFilterNode.months ?? DEFAULT_WINDOW_MONTHS, today);
    return { window: w, dateFilter: w };
  }
  const months = typeof params.months === 'number' ? params.months : DEFAULT_WINDOW_MONTHS;
  return { window: salesWindow(Math.min(months, model.maxMonths), today), dateFilter: null };
}

export async function resolveInteractive(viewer: Viewer, root: PageNode, state: DashboardState, deps: InteractiveDeps): Promise<InteractiveResult> {
  const now = deps.now ?? Date.now;
  const today = deps.today ?? new Date();
  const exportMode = deps.mode === 'export';
  const nodes = collectSourceNodes(root);
  const filterNodes = collectFilterNodes(root);
  const dateFilterNode = filterNodes.find((f) => f.filter === 'date');
  const progressive = Boolean(deps.onEvent);
  const aborted = new Promise<never>((_, reject) => {
    if (deps.signal?.aborted) reject(new DOMException('aborted', 'AbortError'));
    deps.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')), { once: true });
  });
  aborted.catch(() => undefined);
  const orAborted = <T>(p: Promise<T>): Promise<T> => Promise.race([p, aborted]);

  let statusTimer: ReturnType<typeof setTimeout> | undefined;
  const sendStatus = () => {
    clearTimeout(statusTimer);
    statusTimer = undefined;
    deps.onEvent?.({ type: 'sources', sources: page.statuses() });
  };
  const startedAt = now();
  const wholeCached = new Set<string>();
  const page = createPageFacts({
    viewer,
    runtime: deps.runtime,
    slices: deps.slices,
    stamp: deps.stamp ?? '',
    today: today.toISOString().slice(0, 10),
    fresh: state.fresh,
    revalidate: !exportMode,
    now,
    async loadWhole(def, entry, req) {
      const key = `${viewer.userId}|${requestId(entry.key, req)}`;
      const cached = state.fresh ? undefined : deps.cache?.get(key);
      if (cached) {
        wholeCached.add(requestId(entry.key, req));
        return cached;
      }
      const value = { set: await def.loadFacts!(viewer, req, entry, deps.runtime), loadedAt: now() };
      deps.cache?.put(key, value);
      return value;
    },
    onStatus() {
      if (progressive) statusTimer ??= setTimeout(sendStatus, STATUS_EVENT_MS);
    },
  });

  /**
   * One attempt to compute a block. `need` says how much data is enough: 'any' company, or
   * 'complete' (comparisons and running totals: a missing company would look like a drop).
   */
  interface Attempt {
    block: number;
    need: 'any' | 'complete';
    /** Groups read, with the version of the data that was read. */
    used: Map<FactGroup, number>;
    /** Companies left out of every window because one of the windows lacks them. */
    without: Set<number>;
  }
  const attempts = new Map<number, Attempt>();

  /** Windows the page will read, so a short one can reuse the facts of a longer one of the same source. */
  const planned: Array<{ source: string; req: FactRequest }> = [];

  function groupFor(sourceKey: string, entry: CatalogEntry, req: FactRequest): FactGroup {
    const def = SOURCE_REGISTRY.get(sourceKey)!;
    let window = req.window;
    if (deps.slices && def.companySlices && def.windowByDate) {
      for (const p of planned) {
        if (p.source !== sourceKey || p.req.lines !== req.lines || (p.req.role ?? 'any') !== (req.role ?? 'any')) continue;
        if (p.req.window.from <= window.from && p.req.window.to >= window.to) window = p.req.window;
      }
    }
    return page.group(def, entry, { ...req, window });
  }

  function factsFor(sourceKey: string, entry: CatalogEntry, req: FactRequest, attempt: Attempt): FactSet {
    const group = groupFor(sourceKey, entry, req);
    group.blocks.add(attempt.block);
    attempt.used.set(group, group.version());
    if (!group.hasData() && group.settled()) throw group.error() ?? new Error('no data');
    if (!group.settled() && !(progressive && (attempt.need === 'any' ? group.hasData() : group.complete()))) throw new PendingFactsError(group);
    const set = group.facts(attempt.without);
    // The group may cover a longer window than this block asked for.
    const [, from, to] = group.id.split('|');
    if (from === req.window.from && to === req.window.to) return set;
    return { ...set, facts: set.facts.filter((f) => typeof f.date === 'string' && f.date >= req.window.from && f.date <= req.window.to) };
  }

  /** Plans a model block: validates params/state against the model; throws QueryValidationError. */
  function plan(node: PageSourceNode, id: number, entry: CatalogEntry, model: SourceModel): Plan {
    const params = node.params as Record<string, unknown>;
    const { window, dateFilter } = windowFor(model, params, dateFilterNode, state, today);
    const all = filtersForBlock(state, id);
    const applicable = all.filter((f) => findDimension(model, f.dimension)?.filterable);
    const ignored = all.filter((f) => !findDimension(model, f.dimension)?.filterable).map((f) => f.dimension);
    // Fixed filters of the block params (e.g. my_requests {sla: "overdue"}), checked like any filter.
    const fixed = SOURCE_REGISTRY.get(node.source)?.blockFilters?.(node.params) ?? [];
    const baseFilters = validateFilters(model, applicable);
    const filters = [...baseFilters, ...validateFilters(model, fixed)];
    const dims: string[] = [];
    const measures: string[] = [];
    if (node.view === 'pivot') {
      const cfg = { ...params, ...(state.pivots[String(id)] ?? {}) } as Record<string, unknown>;
      dims.push(String(cfg.rows ?? ''));
      if (cfg.columns) dims.push(String(cfg.columns));
      measures.push(String(cfg.values ?? ''));
    } else {
      if (params.drill) {
        const h = model.hierarchies.find((x) => x.key === params.drill);
        if (h) dims.push(...h.levels.slice(0, (state.drill[String(id)]?.length ?? 0) + 1));
      } else if (params.groupBy) dims.push(String(params.groupBy));
      if (typeof params.series === 'string') dims.push(params.series);
      measures.push(String(params.measure ?? params.values ?? model.measures[0]?.key ?? ''));
      if (typeof params.measures === 'string') {
        for (const t of parseMeasureTokens(params.measures)) if (t.kind === 'measure') measures.push(t.key);
      }
      for (const text of insightSpecs(params)) {
        const spec = parseInsight(text);
        if (!spec) continue;
        dims.push(spec.dimension);
        if ('measure' in spec) measures.push(spec.measure);
      }
    }
    const lines = needsLineFacts(model, dims, measures, filters.map((f) => f.dimension));
    const maxMonths = lines ? model.maxLineMonths : model.maxMonths;
    if (monthsSpanned(window.from, window.to) > maxMonths) {
      throw new SourceUserError(
        lines
          ? `Con producto o unidades, el rango de fechas puede ser de máximo ${model.maxLineMonths} meses. Acorte las fechas.`
          : `El rango de fechas puede ser de máximo ${model.maxMonths} meses.`,
        422
      );
    }
    const role = typeof params.role === 'string' ? (params.role as Plan['role']) : undefined;
    return { node, id, entry, model, window, lines, role, filters, baseFilters, ignored, dateFilter };
  }

  async function resolveModelBlock(p: Plan): Promise<ResolvedBlock> {
    const { node, id, model, entry } = p;
    const params = node.params as Record<string, unknown>;
    const attempt = attempts.get(id)!;
    const time = timeSpecOf(params);
    if (time && node.view !== 'table') {
      attempt.need = 'complete';
      // Ask for the compared period now: both are read at the same time.
      if (time.compare) {
        const range = p.dateFilter ?? p.window;
        groupFor(node.source, entry, { window: shiftRange(range, compareOffset(time.compare, range)), lines: p.lines, role: p.role }).blocks.add(id);
      }
    }
    const set = factsFor(node.source, entry, { window: p.window, lines: p.lines, role: p.role }, attempt);
    const facts: FactRow[] = set.facts;
    const base: ResolvedBlock = {
      id,
      view: node.view,
      source: node.source,
      title: node.title,
      applied: [...p.filters.map((f) => f.dimension), ...(p.dateFilter ? [model.dateDimension ?? 'date'] : [])],
      ignored: p.ignored,
      truncated: set.truncated,
    };
    const displayCap = (n: number) => (exportMode ? entry.maxRows : Math.min(n, entry.maxRows));

    if (time && node.view !== 'table') return resolveTimeModelBlock(p, base, time, displayCap);
    if (node.view === 'insights') {
      const lines = insights(model, facts, { filters: p.filters, dateRange: p.dateFilter }, params);
      const out: ResolvedBlock = { ...base, insights: lines, ...(lines.length === 0 ? { leaf: { kind: 'notice', tone: 'info', title: node.title ?? 'Hallazgos', text: 'Sin datos con los filtros actuales.' } } : {}) };
      if (exportMode) out.export = { columns: [{ label: node.title ?? 'Hallazgos', numeric: false }], rows: lines.map((l) => [l.map((x) => x.text).join('')]) };
      return out;
    }
    if (params.top !== undefined && (node.view === 'chart' || node.view === 'stat')) return resolveConcentrationBlock(p, base, facts);
    if (typeof params.measures === 'string' && (node.view === 'chart' || node.view === 'table')) return resolveMultiMeasureBlock(p, base, facts, displayCap);

    if (node.view === 'pivot') {
      const config = validatePivotConfig(model, { ...(params as Partial<PivotConfig>), ...(state.pivots[String(id)] ?? {}) });
      const result = pivot(model, facts, config, p.filters, p.dateFilter, displayCap(OPENUI_LIMITS.maxTableRows));
      const measure = findMeasure(model, config.values)!;
      const view: PivotView = {
        rowLabel: findDimension(model, config.rows)!.label,
        columnLabel: config.columns ? findDimension(model, config.columns)!.label : null,
        measureLabel: measureTitle(measure, config.agg),
        agg: config.agg,
        format: measure.format,
        columnKeys: result.columnKeys,
        rows: result.rows,
        columnTotals: result.columnTotals,
        grandTotal: result.grandTotal,
        hiddenRows: result.hiddenRows,
        hiddenColumns: result.hiddenColumns,
        config,
        options: {
          dimensions: model.dimensions.filter((d) => d.groupable).map((d) => ({ key: d.key, label: d.label })),
          measures: model.measures.map((m) => ({ key: m.key, label: m.label, aggregations: m.aggregations })),
        },
      };
      const out: ResolvedBlock = { ...base, pivot: view, truncated: base.truncated || result.hiddenRows > 0 };
      if (exportMode) {
        const cols = config.columns ? result.columnKeys : [];
        out.export = {
          columns: [
            { label: view.rowLabel, numeric: false },
            ...cols.map((c) => ({ label: c, numeric: true, format: measure.format })),
            { label: `Total ${view.measureLabel}`, numeric: true, format: measure.format },
          ],
          rows: [
            ...result.rows.map((r) => [r.key, ...(config.columns ? r.cells.map(exportValue) : []), exportValue(r.total)]),
            ['Total', ...(config.columns ? result.columnTotals.map(exportValue) : []), exportValue(result.grandTotal)],
          ],
        };
      }
      return out;
    }

    const measureKey = String(params.measure ?? model.measures[0].key);
    const measure = findMeasure(model, measureKey);
    if (!measure) throw new QueryValidationError(`unknown measure: ${measureKey}`);
    const agg = (params.agg as Aggregation | undefined) ?? measure.defaultAggregation;
    if (!measure.aggregations.includes(agg)) throw new QueryValidationError(`aggregation not allowed for ${measure.key}`);

    if (node.view === 'stat') {
      const total = aggregate(model, facts, { groupBy: [], measures: [{ key: measure.key, agg }], filters: p.filters, dateRange: p.dateFilter, limit: 1 });
      const value = total.totals[0] ?? 0;
      let sparkline: number[] | undefined;
      let trend: 'up' | 'down' | 'flat' | undefined;
      const monthDim = model.dimensions.find((d) => d.kind === 'month');
      if (params.sparkline === true && monthDim) {
        const byMonth = aggregate(model, facts, {
          groupBy: [monthDim.key],
          measures: [{ key: measure.key, agg }],
          filters: p.filters,
          dateRange: p.dateFilter,
          limit: OPENUI_LIMITS.maxSparklinePoints,
        });
        const points = byMonth.rows.map((r) => r.values[0]).filter((v) => !isMissing(v));
        if (points.length >= 2) {
          sparkline = points;
          const [a, b] = points.slice(-2);
          trend = b > a ? 'up' : b < a ? 'down' : 'flat';
        }
      }
      const leaf: ChatUiLeaf = {
        kind: 'stat',
        label: node.title ?? measureTitle(measure, agg),
        value: formatMeasure(value, measure, agg),
        hint: node.hint,
        ...(trend ? { trend } : {}),
        ...(sparkline ? { sparkline } : {}),
      };
      const out: ResolvedBlock = { ...base, leaf };
      if (exportMode) out.export = { columns: [{ label: 'Indicador', numeric: false }, { label: 'Valor', numeric: true, format: measure.format }], rows: [[leaf.label, exportValue(value)]] };
      return out;
    }

    // chart / table: group by the drill level or groupBy
    let groupDim: string;
    let drillInfo: BlockDrill | undefined;
    let drillFilters: DimensionFilter[] = [];
    let atLeaf = true;
    if (params.drill) {
      const ds = drillState(model, String(params.drill), state.drill[String(id)] ?? []);
      groupDim = ds.level;
      drillFilters = ds.filters;
      atLeaf = ds.atLeaf;
      drillInfo = {
        hierarchy: ds.hierarchy.key,
        hierarchyLabel: ds.hierarchy.label,
        levels: ds.hierarchy.levels.map((k) => ({ key: k, label: findDimension(model, k)?.label ?? k })),
        path: ds.path,
      };
    } else {
      groupDim = String(params.groupBy ?? model.dimensions.find((d) => d.groupable)!.key);
    }
    const dim = findDimension(model, groupDim);
    if (!dim || !dim.groupable) throw new QueryValidationError(`dimension not groupable: ${groupDim}`);
    const chrono = dim.kind === 'month' || dim.kind === 'date' || dim.kind === 'week';
    const sliced = node.chartType === 'pie' || node.chartType === 'donut' || node.chartType === 'funnel';
    // Heatmap: the groupBy values are the rows (Y) and the series dimension the columns (X).
    const heatmap = node.view === 'chart' && node.chartType === 'heatmap';
    const requested = typeof params.limit === 'number' ? params.limit : 15;
    const limit =
      node.view === 'chart'
        ? exportMode
          ? entry.maxRows
          : heatmap
            ? Math.min(OPENUI_LIMITS.maxHeatmapRows, requested, entry.maxRows)
            : Math.min(sliced ? OPENUI_LIMITS.maxChartSlices : OPENUI_LIMITS.maxChartLabels, chrono ? OPENUI_LIMITS.maxChartLabels : requested, entry.maxRows)
        : displayCap(chrono ? OPENUI_LIMITS.maxTableRows : Math.max(requested, 1));
    const measures =
      node.view === 'table'
        ? [{ key: measure.key, agg }, ...model.measures.filter((m) => m.key !== measure.key && (!m.lineLevel || p.lines)).map((m) => ({ key: m.key, agg: m.defaultAggregation }))]
        : [{ key: measure.key, agg }];
    const sort = params.sort === 'asc' || params.sort === 'desc' ? params.sort : undefined;
    const query: DataQuery = { groupBy: [groupDim], measures, filters: [...p.filters, ...drillFilters], dateRange: p.dateFilter, limit, sort };
    const result = aggregate(model, facts, query);
    // A chart of one measure draws only the groups that have a value.
    if (node.view === 'chart') result.rows = result.rows.filter((r) => !isMissing(r.values[0]));
    const keys = result.rows.map((r) => r.keys[0]);
    const interaction: BlockInteraction | undefined =
      drillInfo && !atLeaf
        ? { mode: 'drill', dimension: groupDim, dimensionLabel: dim.label, keys }
        : dim.filterable
          ? { mode: 'filter', dimension: groupDim, dimensionLabel: dim.label, keys }
          : undefined;
    const decls = measures.map((m) => findMeasure(model, m.key)!);
    // Optional second dimension of a chart (series), e.g. requests by process split by SLA bucket (stacked).
    let split: { names: string[]; values: number[][]; hidden: number; dim: DimensionDecl } | undefined;
    if (node.view === 'chart' && params.series !== undefined && !sliced) {
      const seriesDim = findDimension(model, String(params.series));
      if (!seriesDim || !seriesDim.groupable || seriesDim.key === groupDim) throw new QueryValidationError('series dimension not allowed');
      const cells = aggregate(model, facts, { ...query, groupBy: [groupDim, seriesDim.key], limit: Number.MAX_SAFE_INTEGER });
      const shown = new Set(keys);
      const totals = new Map<string, number>();
      const cell = new Map<string, number>();
      for (const r of cells.rows) {
        if (!shown.has(r.keys[0])) continue;
        totals.set(r.keys[1], (totals.get(r.keys[1]) ?? 0) + (isMissing(r.values[0]) ? 0 : r.values[0]));
        cell.set(JSON.stringify(r.keys), r.values[0]);
      }
      const order = declaredOrder(model, seriesDim.key);
      const time = chronoOrder(model, seriesDim.key);
      const all = [...totals.keys()].sort(order ?? time ?? ((a, b) => (totals.get(b) ?? 0) - (totals.get(a) ?? 0) || a.localeCompare(b, 'es')));
      // Heatmap columns: up to the label cap and the cell cap; a time axis keeps the latest periods.
      const max = heatmap
        ? Math.min(OPENUI_LIMITS.maxChartLabels, Math.floor(OPENUI_LIMITS.maxHeatmapCells / Math.max(1, keys.length)))
        : OPENUI_LIMITS.maxChartSeries;
      const names = heatmap && time && !order ? all.slice(Math.max(0, all.length - max)) : all.slice(0, max);
      split = {
        names,
        values: names.map((n) => keys.map((k) => cell.get(JSON.stringify([k, n])) ?? (measure.emptyIsMissing && agg !== 'count' && agg !== 'sum' ? Number.NaN : 0))),
        hidden: all.length - names.length,
        dim: seriesDim,
      };
    }
    let leaf: ChatUiLeaf;
    if (node.view === 'chart') {
      const values = result.rows.map((r) => (measure.format === 'money' ? Math.round(r.values[0]) : r.values[0]));
      if (sliced && values.some((v) => v < 0)) {
        leaf = notice(node, 'Este tipo de gráfico no admite valores negativos (por ejemplo, notas crédito mayores que la venta). Use barras.');
      } else if (keys.length === 0) {
        leaf = { kind: 'notice', tone: 'info', title: node.title ?? 'Gráfico', text: 'Sin datos con los filtros actuales.' };
      } else if (heatmap && split) {
        // Rows = groupBy values (series of the leaf), columns = series dimension values (labels).
        const s = split;
        leaf = {
          kind: 'chart',
          chartType: 'heatmap',
          title: node.title,
          labels: s.names.map((n) => n.slice(0, OPENUI_LIMITS.maxLabelChars)),
          series: keys.map((k, r) => ({
            name: k.slice(0, OPENUI_LIMITS.maxLabelChars),
            values: s.names.map((_, c) => (measure.format === 'money' ? Math.round(s.values[c][r]) : s.values[c][r])),
          })),
          ...(measureFormat(measure) ? { format: measureFormat(measure) } : {}),
        };
      } else {
        leaf = {
          kind: 'chart',
          chartType: node.chartType ?? 'bar',
          title: node.title,
          labels: keys.map((k) => k.slice(0, OPENUI_LIMITS.maxLabelChars)),
          series: split
            ? split.names.map((n, i) => ({ name: n.slice(0, OPENUI_LIMITS.maxLabelChars), values: split!.values[i].map((v) => (measure.format === 'money' ? Math.round(v) : v)) }))
            : [{ name: measureTitle(measure, agg), values }],
          ...(measureFormat(measure) ? { format: measureFormat(measure) } : {}),
        };
      }
    } else {
      const columns = [dim.label, ...measures.map((m, i) => measureTitle(decls[i], m.agg))].slice(0, OPENUI_LIMITS.maxTableColumns);
      leaf = {
        kind: 'table',
        caption: node.title,
        columns,
        rows: result.rows.map((r) => [r.keys[0], ...r.values.map((v, i) => formatMeasure(v, decls[i], measures[i].agg))].slice(0, OPENUI_LIMITS.maxTableColumns)),
        hiddenRows: result.hiddenRows,
      };
    }
    if (interaction && heatmap && split && interaction.mode === 'filter' && split.dim.filterable) {
      interaction.columns = { dimension: split.dim.key, dimensionLabel: split.dim.label, keys: split.names };
    }
    const out: ResolvedBlock = { ...base, leaf, interaction, drill: drillInfo, truncated: base.truncated || result.hiddenRows > 0 || (split?.hidden ?? 0) > 0 };
    if (exportMode && split) {
      out.export = {
        columns: [{ label: dim.label, numeric: false }, ...split.names.map((n) => ({ label: n, numeric: true, format: measure.format }))],
        rows: keys.map((k, i) => [k, ...split!.values.map((v) => exportValue(v[i]))]),
      };
    } else if (exportMode) {
      out.export = {
        columns: [{ label: dim.label, numeric: false }, ...measures.map((m, i) => ({ label: measureTitle(decls[i], m.agg), numeric: true, format: decls[i].format }))],
        rows: result.rows.map((r) => [r.keys[0], ...r.values.map((v, i) => (decls[i].format === 'money' ? Math.round(v) : exportValue(v)))]),
      };
    }
    return out;
  }

  /** top: share of the total held by the N largest groups (./analytics.ts). */
  function resolveConcentrationBlock(p: Plan, base: ResolvedBlock, facts: FactRow[]): ResolvedBlock {
    const { node, model } = p;
    const params = node.params as Record<string, unknown>;
    const measure = findMeasure(model, String(params.measure ?? model.measures[0].key));
    if (!measure) throw new QueryValidationError('unknown measure');
    const agg = (params.agg as Aggregation | undefined) ?? measure.defaultAggregation;
    const groupBy = String(params.groupBy ?? '');
    const dim = findDimension(model, groupBy);
    if (!dim?.groupable) throw new QueryValidationError(`dimension not groupable: ${groupBy}`);
    const tiers = parseTopTiers(params.top);
    const r = concentration(model, facts, { filters: p.filters, dateRange: p.dateFilter }, groupBy, { key: measure.key, agg }, tiers);
    const pctFormat = { decimals: 1, unit: '%' };
    if (node.view === 'stat') {
      const leaf: ChatUiLeaf = {
        kind: 'stat',
        label: node.title ?? `Top ${tiers[0]} de ${dim.label}`,
        value: formatChartValue(r.values[0] ?? 0, pctFormat),
        hint: node.hint ?? `del total de ${measure.label.toLowerCase()} (${r.groups} en total)`,
      };
      const out: ResolvedBlock = { ...base, leaf };
      if (exportMode) out.export = { columns: [{ label: 'Indicador', numeric: false }, { label: 'Valor %', numeric: true, format: 'percent' }], rows: [[leaf.label, r.values[0] ?? 0]] };
      return out;
    }
    const leaf: ChatUiLeaf =
      r.groups === 0
        ? { kind: 'notice', tone: 'info', title: node.title ?? 'Gráfico', text: 'Sin datos con los filtros actuales.' }
        : { kind: 'chart', chartType: node.chartType ?? 'barH', title: node.title, labels: r.labels, series: [{ name: `% de ${measure.label}`, values: r.values }], format: pctFormat };
    const out: ResolvedBlock = { ...base, leaf };
    if (exportMode) out.export = { columns: [{ label: dim.label, numeric: false }, { label: `% de ${measure.label}`, numeric: true, format: 'percent' }], rows: r.labels.map((l, i) => [l, r.values[i]]) };
    return out;
  }

  /** measures: several series (chart, the last one a line on a combo) or columns (table) (./analytics.ts). */
  function resolveMultiMeasureBlock(p: Plan, base: ResolvedBlock, facts: FactRow[], displayCap: (n: number) => number): ResolvedBlock {
    const { node, model, entry } = p;
    const params = node.params as Record<string, unknown>;
    const groupBy = String(params.groupBy ?? '');
    const dim = findDimension(model, groupBy);
    if (!dim?.groupable) throw new QueryValidationError(`dimension not groupable: ${groupBy}`);
    const chrono = dim.kind === 'month' || dim.kind === 'date' || dim.kind === 'week';
    const requested = typeof params.limit === 'number' ? params.limit : 15;
    const limit =
      node.view === 'chart'
        ? exportMode
          ? entry.maxRows
          : Math.min(OPENUI_LIMITS.maxChartLabels, chrono ? OPENUI_LIMITS.maxChartLabels : requested, entry.maxRows)
        : displayCap(chrono ? OPENUI_LIMITS.maxTableRows : Math.max(requested, 1));
    const sort = params.sort === 'asc' || params.sort === 'desc' ? params.sort : undefined;
    const r = multiMeasure(model, facts, { groupBy: [groupBy], filters: p.filters, dateRange: p.dateFilter, limit, sort }, String(params.measures));
    const fmtOf = (f: string, agg: Aggregation) =>
      f === 'percent' ? { decimals: 1, unit: '%' } : f === 'money' && agg !== 'count' ? { currency: true } : { decimals: agg === 'avg' || agg === 'median' ? 1 : 0 };
    const interaction: BlockInteraction | undefined = dim.filterable ? { mode: 'filter', dimension: groupBy, dimensionLabel: dim.label, keys: r.keys } : undefined;
    let leaf: ChatUiLeaf;
    if (node.view === 'chart') {
      const combo = node.chartType === 'combo';
      const sliced = node.chartType === 'pie' || node.chartType === 'donut' || node.chartType === 'funnel';
      const series = sliced ? r.series.slice(0, 1) : r.series.slice(0, OPENUI_LIMITS.maxChartSeries);
      const left = combo ? series.slice(0, -1) : series;
      const last = series[series.length - 1];
      const leftFmt = fmtOf(left[0]?.format ?? 'number', left[0]?.agg ?? 'sum');
      const format = { ...leftFmt, ...(combo && last ? { rightUnit: last.format === 'percent' ? '%' : undefined } : {}) };
      leaf =
        r.keys.length === 0
          ? { kind: 'notice', tone: 'info', title: node.title ?? 'Gráfico', text: 'Sin datos con los filtros actuales.' }
          : {
              kind: 'chart',
              chartType: node.chartType ?? 'bar',
              title: node.title,
              labels: r.keys.map((k) => k.slice(0, OPENUI_LIMITS.maxLabelChars)),
              series: series.map((x) => ({ name: x.name.slice(0, OPENUI_LIMITS.maxLabelChars), values: x.values })),
              format,
            };
    } else {
      const shown = r.series.slice(0, OPENUI_LIMITS.maxTableColumns - 1);
      leaf = {
        kind: 'table',
        caption: node.title,
        columns: [dim.label, ...shown.map((x) => x.name)],
        rows: r.keys.map((k, i) => [k, ...shown.map((x) => (isMissing(x.values[i] ?? 0) ? MISSING_TEXT : formatChartValue(x.values[i] ?? 0, fmtOf(x.format, x.agg))))]),
        hiddenRows: r.hiddenRows,
      };
    }
    const out: ResolvedBlock = { ...base, leaf, interaction, truncated: base.truncated || r.hiddenRows > 0 };
    if (exportMode) {
      out.export = {
        columns: [{ label: dim.label, numeric: false }, ...r.series.map((x) => ({ label: x.name, numeric: true, format: x.format }))],
        rows: r.keys.map((k, i) => [k, ...r.series.map((x) => exportValue(x.values[i] ?? 0))]),
      };
    }
    return out;
  }

  /** compare / calc (./time-intelligence.ts): every window goes through the same factsFor (scope, cache, audit). */
  async function resolveTimeModelBlock(p: Plan, base: ResolvedBlock, time: TimeSpec, displayCap: (n: number) => number): Promise<ResolvedBlock> {
    const { node, id, model, entry } = p;
    const params = node.params as Record<string, unknown>;
    const view = node.view as 'chart' | 'stat' | 'pivot';
    const pivotConfig = view === 'pivot' ? validatePivotConfig(model, { ...(params as Partial<PivotConfig>), ...(state.pivots[String(id)] ?? {}), ...(time.compare ? { columns: null } : {}) }) : undefined;
    const measureKey = String(pivotConfig?.values ?? params.measure ?? model.measures[0].key);
    const measure = findMeasure(model, measureKey);
    if (!measure) throw new QueryValidationError(`unknown measure: ${measureKey}`);
    const agg = pivotConfig?.agg ?? (params.agg as Aggregation | undefined) ?? measure.defaultAggregation;
    if (!measure.aggregations.includes(agg)) throw new QueryValidationError(`aggregation not allowed for ${measure.key}`);
    const requested = typeof params.limit === 'number' ? params.limit : 15;
    const r = await resolveTimeBlock({
      model,
      view,
      time,
      measure,
      agg,
      filters: p.filters,
      baseFilters: p.baseFilters,
      range: p.dateFilter ?? p.window,
      today,
      maxWindowMonths: p.lines ? model.maxLineMonths : model.maxMonths,
      maxLookbackMonths: model.maxLookbackMonths ?? DEFAULT_LOOKBACK_MONTHS,
      groupBy: typeof params.groupBy === 'string' ? params.groupBy : undefined,
      limit: exportMode ? entry.maxRows : Math.min(OPENUI_LIMITS.maxChartLabels, requested, entry.maxRows),
      sort: params.sort === 'asc' || params.sort === 'desc' ? params.sort : undefined,
      pivotConfig,
      maxRows: displayCap(OPENUI_LIMITS.maxTableRows),
      load: async (range) => factsFor(node.source, entry, { window: range, lines: p.lines, role: p.role }, attempts.get(id)!).facts,
    });
    if (r.kind === 'stat') {
      const leaf: ChatUiLeaf = { kind: 'stat', label: node.title ?? measureTitle(measure, agg), value: r.text, ...(node.hint || r.hint ? { hint: [node.hint, r.hint].filter(Boolean).join(' · ') } : {}), ...(r.trend ? { trend: r.trend } : {}) };
      const out: ResolvedBlock = { ...base, leaf };
      if (exportMode) out.export = { columns: [{ label: 'Indicador', numeric: false }, { label: 'Valor', numeric: true, format: r.percent ? undefined : measure.format }], rows: [[leaf.label, r.value]] };
      return out;
    }
    if (r.kind === 'pivot') {
      const res = r.result;
      const pv: PivotView = {
        rowLabel: findDimension(model, pivotConfig!.rows)!.label,
        columnLabel: r.columnLabel ?? (pivotConfig!.columns ? findDimension(model, pivotConfig!.columns)!.label : null),
        measureLabel: measureTitle(measure, agg),
        agg,
        format: r.percent ? 'percent' : measure.format,
        ...(r.totalLabel ? { totalLabel: r.totalLabel } : {}),
        ...(r.totalPercent ? { totalFormat: 'percent' as const } : {}),
        columnKeys: res.columnKeys,
        rows: res.rows,
        columnTotals: res.columnTotals,
        grandTotal: res.grandTotal,
        hiddenRows: res.hiddenRows,
        hiddenColumns: res.hiddenColumns,
        config: pivotConfig!,
        options: {
          dimensions: model.dimensions.filter((d) => d.groupable).map((d) => ({ key: d.key, label: d.label })),
          measures: model.measures.map((m) => ({ key: m.key, label: m.label, aggregations: m.aggregations })),
        },
      };
      const out: ResolvedBlock = { ...base, pivot: pv, truncated: base.truncated || res.hiddenRows > 0 };
      if (exportMode) {
        const fmt = r.percent ? undefined : measure.format;
        out.export = {
          columns: [
            { label: pv.rowLabel, numeric: false },
            ...(pv.columnLabel ? res.columnKeys.map((c) => ({ label: c, numeric: true, format: fmt })) : []),
            { label: r.totalLabel ?? `Total ${pv.measureLabel}`, numeric: true, format: r.totalPercent ? undefined : fmt },
          ],
          rows: [...res.rows.map((x) => [x.key, ...(pv.columnLabel ? x.cells : []), x.total]), ['Total', ...(pv.columnLabel ? res.columnTotals : []), res.grandTotal]],
        };
      }
      return out;
    }
    const dimKey = typeof params.groupBy === 'string' ? params.groupBy : model.dimensions.find((d) => d.groupable)!.key;
    const dim = findDimension(model, dimKey)!;
    const leaf: ChatUiLeaf =
      r.keys.length === 0
        ? { kind: 'notice', tone: 'info', title: node.title ?? 'Gráfico', text: 'Sin datos con los filtros actuales.' }
        : {
            kind: 'chart',
            chartType: node.chartType ?? 'bar',
            title: node.title,
            labels: r.labels.map((k) => k.slice(0, OPENUI_LIMITS.maxLabelChars)),
            series: r.series.map((x) => ({ name: x.name.slice(0, OPENUI_LIMITS.maxLabelChars), values: measure.format === 'money' && !r.percent ? x.values.map(Math.round) : x.values })),
            ...(r.format ? { format: r.format } : {}),
          };
    const interaction: BlockInteraction | undefined = dim.filterable ? { mode: 'filter', dimension: dimKey, dimensionLabel: dim.label, keys: r.keys } : undefined;
    const out: ResolvedBlock = { ...base, leaf, interaction };
    if (exportMode) {
      out.export = {
        columns: r.export.columns.map((c, i) => ({ label: c.label, numeric: i > 0, ...(i > 0 && !c.percent ? { format: measure.format } : {}) })),
        rows: r.export.rows,
      };
    }
    return out;
  }

  async function resolveBlock(node: PageSourceNode, id: number): Promise<ResolvedBlock> {
    const base: ResolvedBlock = { id, view: node.view, source: node.source, title: node.title, applied: [], ignored: [], truncated: false };
    const entry = deps.catalog.get(node.source);
    const def = SOURCE_REGISTRY.get(node.source);
    try {
      if (!entry || !def || !entry.active || !deps.allowedKeys.has(node.source)) throw new SourceAccessError(`data source not allowed: ${node.source}`);
      const paramsError = checkSourceParams(node.source, node.params, node.view);
      if (paramsError) throw new SourceUserError(paramsError, 400);
      if (def.model && def.loadFacts && def.isModelBlock?.(node.params, node.view)) {
        const model = effectiveModel(def.model, entry.allowedColumns);
        return await resolveModelBlock(plan(node, id, entry, model));
      }
      // Static block (e.g. my_requests {view: "list"}): same resolver as before, no interaction.
      const started = now();
      const attempt = attempts.get(id)!;
      // Sources read company by company share their facts with the other blocks (and audit them once).
      const shared = Boolean(deps.slices && def.companySlices && def.staticRequest);
      // A list keeps its own months, but it follows the page filters on the fields it has.
      const listModel = shared && def.model ? effectiveModel(def.model, entry.allowedColumns) : null;
      const asked = filtersForBlock(state, id);
      const usable = listModel ? validateFilters(listModel, asked.filter((f) => findDimension(listModel, f.dimension)?.filterable)) : [];
      const runtime: SourceRuntime = shared
        ? {
            ...deps.runtime,
            sharedFacts: async (req) => {
              const set = factsFor(node.source, entry, req, attempt);
              return usable.length ? { ...set, facts: applyFilters(set.facts, usable, null, null) } : set;
            },
          }
        : deps.runtime;
      const leaf = await resolveSourceNode(viewer, node, { catalog: deps.catalog, allowedKeys: deps.allowedKeys, runtime, log: deps.log, pageId: deps.pageId });
      if (!shared) await deps.log({
        event: 'query',
        pageId: deps.pageId,
        sourceKey: node.source,
        viewerUserId: viewer.userId,
        companyId: entry.companyScope === 'fixed' ? entry.companyId : null,
        rowCount: leaf.kind === 'table' ? leaf.rows.length : leaf.kind === 'chart' ? leaf.labels.length : 1,
        durationMs: now() - started,
        detail: `${exportMode ? 'export ' : ''}static #${id} ${node.view} ${JSON.stringify(node.params)}`.slice(0, 400),
      });
      const applied = usable.map((f) => f.dimension);
      const out: ResolvedBlock = { ...base, leaf, applied, ignored: asked.map((f) => f.dimension).filter((d) => !applied.includes(d)) };
      if (exportMode && leaf.kind === 'table') out.export = { columns: leaf.columns.map((c) => ({ label: c, numeric: false })), rows: leaf.rows };
      if (exportMode && leaf.kind === 'stat') out.export = { columns: [{ label: 'Indicador', numeric: false }, { label: 'Valor', numeric: false }], rows: [[leaf.label, leaf.value]] };
      if (exportMode && leaf.kind === 'chart') out.export = { columns: [{ label: 'Grupo', numeric: false }, { label: leaf.series[0]?.name ?? 'Valor', numeric: true }], rows: leaf.labels.map((l, i) => [l, leaf.series[0]?.values[i] ?? null]) };
      return out;
    } catch (error) {
      if (error instanceof PendingFactsError) throw error;
      const denied = error instanceof SourceAccessError;
      await deps.log({
        event: denied ? 'denied' : 'error',
        pageId: deps.pageId,
        sourceKey: node.source,
        viewerUserId: viewer.userId,
        detail: `#${id} ${(error instanceof Error ? error.message : String(error)).slice(0, 380)}`,
      });
      if (denied) return { ...base, leaf: notice(node, 'No tiene permiso para ver este origen de datos. El tablero solo muestra lo que su usuario puede consultar.') };
      if (error instanceof QueryValidationError) return { ...base, leaf: notice(node, 'El filtro o la configuración pedida no es válida para este origen de datos.') };
      if (error instanceof SourceUserError) return { ...base, leaf: notice(node, error.status === 400 ? 'Los parámetros de este origen de datos no son válidos.' : error.message) };
      return { ...base, leaf: notice(node, 'No se pudo consultar este origen de datos en este momento.') };
    }
  }

  const sections = sectionsOf(root);
  const outline = (n: PageSourceNode, i: number) => ({ specKey: blockSpecKey(n), ...(sections[i] ? { section: sections[i] } : {}) });

  // Windows known beforehand. Invalid blocks are skipped here: they become notices when resolved.
  nodes.forEach((node, i) => {
    const entry = deps.catalog.get(node.source);
    const def = SOURCE_REGISTRY.get(node.source);
    if (!entry?.active || !def?.windowByDate || !deps.allowedKeys.has(node.source)) return;
    try {
      if (def.model && def.isModelBlock?.(node.params, node.view)) {
        const p = plan(node, i, entry, effectiveModel(def.model, entry.allowedColumns));
        planned.push({ source: node.source, req: { window: p.window, lines: p.lines, role: p.role } });
        // The default window of the page is usually stored already: a shorter range reuses it.
        if (state.dateRange && p.dateFilter) planned.push({ source: node.source, req: { window: salesWindow(dateFilterNode?.months ?? DEFAULT_WINDOW_MONTHS, today), lines: p.lines, role: p.role } });
      } else if (def.staticRequest) {
        planned.push({ source: node.source, req: def.staticRequest(node.params, entry) });
      }
    } catch {
      // reported by resolveBlock
    }
  });
  planned.sort((a, b) => windowMonths(a.req.window) - windowMonths(b.req.window));

  /** Lets several companies arrive before computing again; ends as soon as all of them did. */
  async function pause(groups: FactGroup[], ms: number): Promise<void> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let over = false;
    const timeUp = new Promise<void>((r) => {
      timer = setTimeout(() => {
        over = true;
        r();
      }, ms);
    });
    try {
      while (!over && !groups.every((g) => g.settled())) await orAborted(Promise.race([timeUp, ...groups.map((g) => g.changed())]));
    } finally {
      clearTimeout(timer);
    }
  }

  /** Computes a block, sends it, and computes it again while its companies keep arriving. */
  async function driveBlock(node: PageSourceNode, id: number): Promise<ResolvedBlock> {
    let shown: { block: ResolvedBlock; versions: string } | undefined;
    for (;;) {
      if (progressive) await new Promise((r) => setImmediate(r)); // one block at a time: other requests get their turn
      let attempt: Attempt = { block: id, need: 'any', used: new Map(), without: new Set() };
      attempts.set(id, attempt);
      let wait: FactGroup[] = [];
      const before = shown?.versions;
      try {
        let block = await resolveBlock(node, id);
        const groups = [...attempt.used.keys()];
        const missing = attempt.need === 'complete' ? new Set(groups.flatMap((g) => g.missing())) : new Set<number>();
        if (missing.size > 0 && groups.length > 1) {
          attempt = { ...attempt, used: new Map(), without: missing };
          attempts.set(id, attempt);
          block = await resolveBlock(node, id);
        }
        const versions = [...attempt.used].map(([g, v]) => `${g.id}#${v}`).join();
        if (versions !== before || !shown) {
          shown = { block: { ...block, ...outline(node, id), ...(deps.slices && groups.length ? { groups: groups.map((g) => g.id) } : {}) }, versions };
          deps.onEvent?.({ type: 'block', block: shown.block });
        }
        // Something arrived while the block was being computed.
        if ([...attempt.used].some(([g, v]) => g.version() !== v)) continue;
        wait = groups.filter((g) => !g.settled());
        if (wait.length === 0) return shown.block;
      } catch (error) {
        if (!(error instanceof PendingFactsError)) throw error;
        wait = [error.group];
      }
      // The facts may arrive between the attempt and this line (a static block answers later than it
      // asked). A settled group does not change again: waiting for it would never end.
      if (wait.some((g) => g.settled())) continue;
      const changes = wait.map((g) => ({ g, version: g.version() }));
      do {
        await orAborted(Promise.race(wait.map((g) => g.changed())));
      } while (shown && changes.every(({ g, version }) => g.version() === version && !g.settled()));
      if (shown) await pause(wait, RECOMPUTE_MS);
    }
  }

  // Slicers: value lists come from the source facts in the viewer's scope (same window as the page).
  function buildSlicers(): { slicers: Slicer[]; wait: FactGroup[] } {
    const slicers: Slicer[] = [];
    const wait: FactGroup[] = [];
    for (const f of filterNodes) {
      if (f.filter === 'date') {
        const model = nodes.map((n) => SOURCE_REGISTRY.get(n.source)?.model).find((m) => m?.dateDimension === f.dimension);
        const range = state.dateRange ?? salesWindow(f.months ?? DEFAULT_WINDOW_MONTHS, today);
        slicers.push({ kind: 'date', dimension: f.dimension, label: f.label, range, maxMonths: model?.maxMonths ?? 12 });
        continue;
      }
      const empty: Slicer = { kind: 'values', dimension: f.dimension, label: f.label, values: [] };
      const sourceKey =
        f.source ??
        nodes.find((n) => {
          const def = SOURCE_REGISTRY.get(n.source);
          return def?.model && deps.allowedKeys.has(n.source) && findDimension(def.model, f.dimension)?.filterable;
        })?.source;
      const entry = sourceKey ? deps.catalog.get(sourceKey) : undefined;
      const def = sourceKey ? SOURCE_REGISTRY.get(sourceKey) : undefined;
      if (!sourceKey || !entry || !def?.model || !def.loadFacts || !entry.active || !deps.allowedKeys.has(sourceKey)) {
        slicers.push(empty);
        continue;
      }
      const model = effectiveModel(def.model, entry.allowedColumns);
      const dim = findDimension(model, f.dimension);
      const { window } = windowFor(model, {}, dateFilterNode, state, today);
      const lines = Boolean(dim?.lineLevel);
      if (!dim?.filterable || (lines && monthsSpanned(window.from, window.to) > model.maxLineMonths)) {
        slicers.push(empty);
        continue;
      }
      const attempt: Attempt = { block: -1, need: 'any', used: new Map(), without: new Set() };
      try {
        const set = factsFor(sourceKey, entry, { window, lines }, attempt);
        const { values, truncated } = distinctValues(set.facts, dim.key, undefined, dim.order, chronoOrder(model, dim.key) ?? undefined);
        slicers.push({ ...empty, values, valuesTruncated: truncated });
      } catch (error) {
        slicers.push(error instanceof PendingFactsError ? { ...empty, pending: true } : empty);
      }
      wait.push(...[...attempt.used.keys()].filter((g) => !g.settled()));
    }
    return { slicers, wait };
  }

  async function driveSlicers(): Promise<Slicer[]> {
    let sent = '';
    for (;;) {
      const { slicers, wait } = buildSlicers();
      const text = JSON.stringify(slicers);
      if (text !== sent) deps.onEvent?.({ type: 'slicers', slicers });
      sent = text;
      if (wait.length === 0) return slicers;
      await orAborted(Promise.race(wait.map((g) => g.changed())));
      if (progressive) await pause(wait, RECOMPUTE_MS / 2);
    }
  }

  const layout = layoutOf(root, { n: 0 }) ?? { kind: 'stack', direction: 'column', children: [] };
  let blocks: ResolvedBlock[];
  let slicers: Slicer[];
  try {
    deps.onEvent?.({
      type: 'layout',
      layout,
      blocks: nodes.map((n, i) => ({ id: i, view: n.view, source: n.source, title: n.title, ...outline(n, i) })),
      slicers: filterNodes.map((f): Slicer => {
        if (f.filter === 'date') return { kind: 'date', dimension: f.dimension, label: f.label, range: state.dateRange ?? salesWindow(f.months ?? DEFAULT_WINDOW_MONTHS, today) };
        return { kind: 'values', dimension: f.dimension, label: f.label, values: [], pending: true };
      }),
    });
    [blocks, slicers] = await Promise.all([Promise.all(nodes.map(driveBlock)), driveSlicers()]);
    if (progressive) sendStatus();
  } finally {
    clearTimeout(statusTimer);
    page.dispose();
    await logAccess();
  }

  const refreshedAt = new Date(Math.min(now(), ...page.groups().filter((g) => g.hasData()).map((g) => g.facts().loadedAt))).toISOString();
  deps.onEvent?.({ type: 'done', refreshedAt });
  return { layout, blocks, slicers, refreshedAt, sources: page.statuses() };

  /** One audit row per data access (source + window), listing the blocks it served. */
  async function logAccess(): Promise<void> {
    for (const group of page.groups()) {
      if (!group.hasData()) continue;
      const set = group.facts();
      const cached = deps.slices && group.missing().length === 0 && set.loadedAt < startedAt ? ' cache' : wholeCached.has(group.id) ? ' cache' : '';
      await deps.log({
        event: 'query',
        pageId: deps.pageId,
        sourceKey: group.source,
        viewerUserId: viewer.userId,
        companyId: set.companyId,
        rowCount: set.facts.length,
        durationMs: (group.settledAt() ?? now()) - startedAt,
        detail: `${exportMode ? 'export' : 'interactive'}${cached} ${group.id.split('|').slice(1).join(' ')} blocks=${[...group.blocks].filter((x) => x >= 0).join(',')} filters=${JSON.stringify(state.filters.map((f) => f.dimension).concat(state.crossFilters.map((c) => c.dimension)))}`.slice(0, 400),
      });
    }
  }
}

/** Section title of every source node, in document order (a Section applies until the next one). */
export function sectionsOf(root: PageNode): Array<string | undefined> {
  const out: Array<string | undefined> = [];
  let current: string | undefined;
  const walk = (node: PageNode) => {
    if (node.kind === 'heading') current = node.title;
    else if (node.kind === 'source') out.push(current);
    else if (node.kind === 'stack') node.children.forEach(walk);
  };
  walk(root);
  return out;
}

/** Number of data accesses a state will cost at most (rate limit): one per distinct source on the page. */
export function estimatedQueries(root: PageNode): number {
  return new Set(collectSourceNodes(root).map((n) => n.source)).size;
}

export { keyOf };
export { filtersForBlock, toggleCrossFilter, toggleCrossFilterCell, type CrossFilter } from './cross-filter';
