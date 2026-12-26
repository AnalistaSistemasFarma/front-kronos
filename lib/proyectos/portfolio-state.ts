/**
 * Projects portfolio state that survives opening a project and coming back (2026-12-11, requested
 * by Nicolás: the zoom, filters and scroll were lost after "← Proyectos").
 *
 * - The VIEW STATE (cards/timeline, zoom, Active/Archived, filters, search, sort) lives in the URL query of
 *   /process/proyectos, so the browser Back button restores it and the link can be shared.
 * - The LAST LIST QUERY is also kept in sessionStorage, so the "← Proyectos" links of a project page
 *   go back to the same view (they are plain links, not history.back()).
 * - The SCROLL POSITION (list vertical, timeline horizontal) is kept in sessionStorage keyed per
 *   route (path + query), because it changes too often for the URL.
 *
 * Storage can be missing or throw (private window, blocked site data, previews): every access is
 * wrapped and the screen works without it. Pure module: tested in __tests__/portfolio-state.test.ts.
 */
import { PORTFOLIO_ZOOMS, type PortfolioZoom } from './portfolio-timeline';
import { PROJECT_STATUSES, type PortfolioFilter, type ProjectHealth, type ProjectStatus } from './schedule-rules';
import { DEFAULT_PORTFOLIO_SORT, isPortfolioSort, PRIORITY_FILTER_VALUES, type PortfolioSort, type PriorityFilterValue } from './priority-rules';

export const PORTFOLIO_PATH = '/process/proyectos';

export type PortfolioViewMode = 'cards' | 'timeline';
export type PortfolioListScope = 'active' | 'archived';

export interface PortfolioUrlState {
  view: PortfolioViewMode;
  zoom: PortfolioZoom;
  scope: PortfolioListScope;
  search: string;
  filter: PortfolioFilter;
  /** "Ordenar por" (2026-12-11). Optional for older callers; default priority. */
  sort?: PortfolioSort;
}

export const DEFAULT_PORTFOLIO_ZOOM: PortfolioZoom = 'mes';

/** Query keys owned by the portfolio. Any other key (e.g. "nuevo") is left untouched. */
export const PORTFOLIO_QUERY_KEYS = ['view', 'zoom', 'scope', 'q', 'status', 'health', 'company', 'responsible', 'from', 'to', 'priority', 'sort'] as const;

const PROJECT_HEALTHS: readonly ProjectHealth[] = ['on_track', 'at_risk', 'delayed', 'closed'];
const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;
const MAX_SEARCH = 200;
const MAX_LIST = 50;

type ParamsLike = { get(name: string): string | null };

function csv(v: string | null): string[] {
  if (!v) return [];
  return v
    .split(',')
    .map((x) => x.trim())
    .filter(Boolean)
    .slice(0, MAX_LIST);
}

function oneOf<T extends string>(allowed: readonly T[], values: string[]): T[] {
  const out: T[] = [];
  for (const v of values) if ((allowed as readonly string[]).includes(v) && !out.includes(v as T)) out.push(v as T);
  return out;
}

/**
 * Reads the portfolio state from the URL. Unknown or malformed values fall back to the defaults, so
 * a hand-edited or old link never breaks the screen. `view` is null when the URL does not say (the
 * caller then uses the view remembered in the browser).
 */
export function parsePortfolioState(params: ParamsLike): Omit<PortfolioUrlState, 'view' | 'sort'> & { view: PortfolioViewMode | null; sort: PortfolioSort } {
  const view = params.get('view');
  const sort = params.get('sort');
  const zoom = params.get('zoom');
  const company = Number.parseInt(params.get('company') ?? '', 10);
  const from = params.get('from');
  const to = params.get('to');
  return {
    view: view === 'timeline' || view === 'cards' ? view : null,
    zoom: zoom && (PORTFOLIO_ZOOMS as readonly string[]).includes(zoom) ? (zoom as PortfolioZoom) : DEFAULT_PORTFOLIO_ZOOM,
    scope: params.get('scope') === 'archived' ? 'archived' : 'active',
    search: (params.get('q') ?? '').slice(0, MAX_SEARCH),
    sort: isPortfolioSort(sort) ? sort : DEFAULT_PORTFOLIO_SORT,
    filter: {
      statuses: oneOf<ProjectStatus>(PROJECT_STATUSES, csv(params.get('status'))),
      healths: oneOf<ProjectHealth>(PROJECT_HEALTHS, csv(params.get('health'))),
      companyId: Number.isInteger(company) && company > 0 ? company : null,
      responsibleIds: [...new Set(csv(params.get('responsible')))],
      from: from && ISO_DAY.test(from) ? from : null,
      to: to && ISO_DAY.test(to) ? to : null,
      priorities: oneOf<PriorityFilterValue>(PRIORITY_FILTER_VALUES, csv(params.get('priority'))),
    },
  };
}

/**
 * Writes the portfolio state into a query string (without "?"). Only values that differ from the
 * defaults are written, so the plain list keeps the plain URL. Keys that are not the portfolio's
 * (`base`) are kept as they are. `defaultSort` is the order of a plain URL on this screen: priority,
 * or the planned end on a phone (the agenda, 2026-12-25).
 */
export function serializePortfolioState(state: PortfolioUrlState, base: string = '', defaultSort: PortfolioSort = DEFAULT_PORTFOLIO_SORT): string {
  const q = new URLSearchParams(base);
  for (const k of PORTFOLIO_QUERY_KEYS) q.delete(k);
  const f = state.filter;
  if (state.view === 'timeline') q.set('view', 'timeline');
  if (state.zoom !== DEFAULT_PORTFOLIO_ZOOM) q.set('zoom', state.zoom);
  if (state.scope === 'archived') q.set('scope', 'archived');
  const search = state.search.trim();
  if (search) q.set('q', search.slice(0, MAX_SEARCH));
  if (f.statuses.length > 0) q.set('status', f.statuses.join(','));
  if ((f.healths?.length ?? 0) > 0) q.set('health', (f.healths ?? []).join(','));
  if (f.companyId !== null) q.set('company', String(f.companyId));
  if (f.responsibleIds.length > 0) q.set('responsible', f.responsibleIds.join(','));
  if (f.from) q.set('from', f.from);
  if (f.to) q.set('to', f.to);
  if ((f.priorities?.length ?? 0) > 0) q.set('priority', (f.priorities ?? []).join(','));
  if (state.sort && state.sort !== defaultSort) q.set('sort', state.sort);
  return q.toString();
}

/** Puts the portfolio query (`query`) into a current query (`base`), keeping the keys that are not the portfolio's. */
export function mergePortfolioQuery(query: string, base: string): string {
  const out = new URLSearchParams(base);
  for (const k of PORTFOLIO_QUERY_KEYS) out.delete(k);
  for (const [k, v] of new URLSearchParams(query)) if ((PORTFOLIO_QUERY_KEYS as readonly string[]).includes(k)) out.set(k, v);
  return out.toString();
}

/** Whether two filters are the same (used to avoid rewriting the URL when nothing changed). */
export function sameFilter(a: PortfolioFilter, b: PortfolioFilter): boolean {
  const eq = (x: readonly string[] = [], y: readonly string[] = []) => x.length === y.length && x.every((v, i) => v === y[i]);
  return (
    eq(a.statuses, b.statuses) &&
    eq(a.healths, b.healths) &&
    a.companyId === b.companyId &&
    eq(a.responsibleIds, b.responsibleIds) &&
    a.from === b.from &&
    a.to === b.to &&
    eq(a.priorities, b.priorities)
  );
}

// ─── Session storage: last list query and scroll per route ───

type StorageLike = Pick<Storage, 'getItem' | 'setItem'>;

export const LAST_QUERY_KEY = 'projects.portfolio.lastQuery';
export const SCROLL_KEY_PREFIX = 'projects.portfolio.scroll:';

function sessionStore(): StorageLike | null {
  try {
    return typeof window === 'undefined' ? null : window.sessionStorage;
  } catch {
    return null;
  }
}

/** Remembers the list query (without "?") for the "← Proyectos" links. */
export function writeLastListQuery(query: string, storage: StorageLike | null = sessionStore()): void {
  try {
    storage?.setItem(LAST_QUERY_KEY, query);
  } catch {
    /* Blocked storage: the links go to the plain list. */
  }
}

/** The list URL to go back to: the plain list, or the last list query of this tab. */
export function portfolioListHref(storage: StorageLike | null = sessionStore()): string {
  try {
    const q = storage?.getItem(LAST_QUERY_KEY) ?? '';
    // Only our own query: a stored value that is not a plain query string is ignored.
    if (!q || q.length > 2000 || /[#?\s]/.test(q)) return PORTFOLIO_PATH;
    return `${PORTFOLIO_PATH}?${q}`;
  } catch {
    return PORTFOLIO_PATH;
  }
}

export interface PortfolioScroll {
  /** Vertical scroll of the list box. */
  top: number;
  /** Horizontal scroll of the timeline box (null when the timeline was not shown). */
  timelineLeft: number | null;
}

/** Storage key of one route (path + query): each view keeps its own position. */
export function scrollKeyOf(path: string, query: string): string {
  return `${SCROLL_KEY_PREFIX}${path}${query ? `?${query}` : ''}`;
}

export function writePortfolioScroll(key: string, scroll: PortfolioScroll, storage: StorageLike | null = sessionStore()): void {
  try {
    storage?.setItem(key, JSON.stringify({ top: Math.max(0, Math.round(scroll.top)), timelineLeft: scroll.timelineLeft === null ? null : Math.max(0, Math.round(scroll.timelineLeft)) }));
  } catch {
    /* Blocked storage: the position is not restored. */
  }
}

export function readPortfolioScroll(key: string, storage: StorageLike | null = sessionStore()): PortfolioScroll | null {
  try {
    const raw = storage?.getItem(key);
    if (!raw) return null;
    const v = JSON.parse(raw) as { top?: unknown; timelineLeft?: unknown };
    const num = (x: unknown) => (typeof x === 'number' && Number.isFinite(x) && x >= 0 ? x : null);
    const top = num(v.top);
    if (top === null) return null;
    return { top, timelineLeft: num(v.timelineLeft) };
  } catch {
    return null;
  }
}
