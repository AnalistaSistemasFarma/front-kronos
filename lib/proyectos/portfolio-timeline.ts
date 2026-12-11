/**
 * Projects portfolio timeline (2026-12-11): the zoom levels of the portfolio Gantt, the range each one
 * shows, where the box scrolls on open, and how many projects stay outside the view. Pure functions,
 * so the tests cover them and the component (components/proyectos/portfolio/PortfolioGantt.tsx) only
 * paints the result.
 *
 * Week / month / quarter keep the task schedule geometry (lib/proyectos/cronograma-rules.ts). Two
 * zooms only live here:
 *   - "year": a fixed 2 px per day, quarter + month header;
 *   - "all": FIT the whole range of the visible projects (and today) into the box width.
 */
import { diasEntre, isoDeUtc, marcasGantt, PX_POR_DIA, rangoGantt, sumarDias, ZOOM_LABELS, ZOOMS, type ZoomGantt } from './cronograma-rules';

/** A header mark of the timeline (same shape as the task schedule's). */
type TimelineMark = ReturnType<typeof marcasGantt>['mayores'][number];

export type PortfolioZoom = ZoomGantt | 'year' | 'all';
export const PORTFOLIO_ZOOMS: readonly PortfolioZoom[] = [...ZOOMS, 'year', 'all'];
export const PORTFOLIO_ZOOM_LABELS: Record<PortfolioZoom, string> = { ...ZOOM_LABELS, year: 'Año', all: 'Todo' };

export function isPortfolioZoom(v: unknown): v is PortfolioZoom {
  return typeof v === 'string' && (PORTFOLIO_ZOOMS as readonly string[]).includes(v);
}

/** Pixels per day of the "year" zoom (a year is about 730 px wide). */
export const YEAR_PX_PER_DAY = 2;
/** "all" never goes below this (a 10-year range on a phone would be unreadable anyway). */
export const MIN_FIT_PX_PER_DAY = 0.25;
/** "all" never goes above the month zoom: a 3-week range does not need giant days. */
export const MAX_FIT_PX_PER_DAY = PX_POR_DIA.mes;
/** Hard cap of the "all" range (ten years), like MAX_DIAS_GANTT for the other zooms. */
export const MAX_FIT_DAYS = 10 * 366;

export interface TimelineSpan {
  start: string;
  end: string;
}

export interface TimelineGeometry {
  from: string;
  to: string;
  days: number;
  pxPerDay: number;
  majors: TimelineMark[];
  minors: TimelineMark[];
}

const MONTHS_SHORT = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];

function monthStart(iso: string): string {
  return `${iso.slice(0, 7)}-01`;
}

function monthEnd(iso: string): string {
  const [y, m] = iso.split('-').map(Number);
  return isoDeUtc(Date.UTC(y, m, 0));
}

function quarterStart(iso: string): string {
  const [y, m] = iso.split('-').map(Number);
  return `${y}-${String(Math.floor((m - 1) / 3) * 3 + 1).padStart(2, '0')}-01`;
}

function quarterEnd(iso: string): string {
  const [y, m] = iso.split('-').map(Number);
  return isoDeUtc(Date.UTC(y, Math.floor((m - 1) / 3) * 3 + 3, 0));
}

/**
 * Range of the "all" zoom: from the first start to the last end of the projects (today included, so
 * the TODAY line is always there), rounded to whole months.
 */
export function fitRange(spans: readonly TimelineSpan[], today: string): { from: string; to: string; days: number } {
  let min = today;
  let max = today;
  for (const s of spans) {
    if (s.start < min) min = s.start;
    if (s.end > max) max = s.end;
  }
  let from = monthStart(min);
  const to = monthEnd(max);
  if (diasEntre(from, to) + 1 > MAX_FIT_DAYS) {
    // Too long: keep the most recent ten years, starting on the first whole month inside the cap.
    const earliest = sumarDias(to, -(MAX_FIT_DAYS - 1));
    from = earliest.endsWith('-01') ? earliest : sumarDias(monthEnd(earliest), 1);
  }
  return { from, to, days: diasEntre(from, to) + 1 };
}

/** Pixels per day that make `days` fit in `trackWidth` (clamped; a bad width falls back to the max). */
export function fitPxPerDay(days: number, trackWidth: number): number {
  if (!(trackWidth > 0) || !(days > 0)) return MAX_FIT_PX_PER_DAY;
  return Math.min(MAX_FIT_PX_PER_DAY, Math.max(MIN_FIT_PX_PER_DAY, trackWidth / days));
}

/** Quarter + month header for the wide zooms ("year" and "all"); months too narrow lose the label. */
function wideMarks(from: string, to: string, px: number): { majors: TimelineMark[]; minors: TimelineMark[] } {
  const total = (diasEntre(from, to) + 1) * px;
  const pos = (d: string) => Math.max(0, diasEntre(from, d) * px);
  const endPos = (d: string) => Math.min(total, (diasEntre(from, d) + 1) * px);
  const majors: TimelineMark[] = [];
  for (let d = quarterStart(from); d <= to; d = sumarDias(quarterEnd(d), 1)) {
    const [y, m] = d.split('-').map(Number);
    const left = pos(d);
    const width = endPos(quarterEnd(d)) - left;
    // A narrow quarter shows only "T1"; the year goes on the first quarter of each year or the first mark.
    const label = width >= 52 || majors.length === 0 || m === 1 ? `T${Math.floor((m - 1) / 3) + 1} ${y}` : `T${Math.floor((m - 1) / 3) + 1}`;
    majors.push({ fecha: d, left, width, etiqueta: width >= 18 ? label : '' });
  }
  const minors: TimelineMark[] = [];
  for (let d = monthStart(from); d <= to; d = sumarDias(monthEnd(d), 1)) {
    const left = pos(d);
    const width = endPos(monthEnd(d)) - left;
    const name = MONTHS_SHORT[Number(d.slice(5, 7)) - 1];
    minors.push({
      fecha: d,
      left,
      width,
      etiqueta: width >= 26 ? name : width >= 12 ? name[0].toUpperCase() : '',
    });
  }
  return { majors, minors };
}

/**
 * Geometry of the portfolio timeline for a zoom. `trackWidth` is the visible width of the bars area
 * (the box minus the names column); only "all" uses it.
 */
export function portfolioTimelineGeometry(spans: readonly TimelineSpan[], today: string, zoom: PortfolioZoom, trackWidth: number): TimelineGeometry {
  if (zoom === 'all') {
    const r = fitRange(spans, today);
    const px = fitPxPerDay(r.days, trackWidth);
    return {
      from: r.from,
      to: r.to,
      days: r.days,
      pxPerDay: px,
      ...wideMarks(r.from, r.to, px),
    };
  }
  const base: ZoomGantt = zoom === 'year' ? 'trimestre' : zoom;
  const r = rangoGantt(
    spans.map((s) => ({ inicio: s.start, fin: s.end })),
    today,
    base,
  );
  if (zoom === 'year')
    return {
      from: r.desde,
      to: r.hasta,
      days: r.dias,
      pxPerDay: YEAR_PX_PER_DAY,
      ...wideMarks(r.desde, r.hasta, YEAR_PX_PER_DAY),
    };
  const m = marcasGantt(r.desde, r.hasta, zoom);
  return {
    from: r.desde,
    to: r.hasta,
    days: r.dias,
    pxPerDay: PX_POR_DIA[zoom],
    majors: m.mayores,
    minors: m.menores,
  };
}

/** Left and right edge (px, inside the track) of a span. The end counts as a whole day. */
export function spanPixels(s: TimelineSpan, from: string, px: number): { left: number; right: number } {
  const left = diasEntre(from, s.start) * px;
  const right = (diasEntre(from, s.end) + 1) * px;
  return { left, right: Math.max(right, left + px) };
}

/** How many spans do NOT intersect the visible window [scrollLeft, scrollLeft + trackWidth]. */
export function countOutsideView(spans: readonly TimelineSpan[], from: string, px: number, scrollLeft: number, trackWidth: number): number {
  const a = scrollLeft;
  const b = scrollLeft + trackWidth;
  let n = 0;
  for (const s of spans) {
    const p = spanPixels(s, from, px);
    if (p.right <= a || p.left >= b) n++;
  }
  return n;
}

/**
 * Where the box scrolls on open or on a zoom change. TODAY goes a third into the view, as before; but
 * when no bar would be visible there (e.g. only finished projects, all in the past), it scrolls to the
 * bar nearest to today instead: a past bar ends at two thirds of the view, a future bar starts at one
 * third. Never below 0 nor past the end.
 */
export function initialScrollLeft(spans: readonly TimelineSpan[], from: string, px: number, today: string, trackWidth: number, contentWidth: number): number {
  const maxScroll = Math.max(0, contentWidth - trackWidth);
  const clamp = (x: number) => Math.min(maxScroll, Math.max(0, Math.round(x)));
  const xToday = diasEntre(from, today) * px + px / 2;
  const preferred = clamp(xToday - trackWidth / 3);
  if (spans.length === 0 || countOutsideView(spans, from, px, preferred, trackWidth) < spans.length) return preferred;
  let best: { left: number; right: number } | null = null;
  let bestGap = Infinity;
  for (const s of spans) {
    const p = spanPixels(s, from, px);
    const gap = p.right <= preferred ? preferred - p.right : p.left - (preferred + trackWidth);
    if (gap < bestGap) {
      bestGap = gap;
      best = p;
    }
  }
  if (!best) return preferred;
  return best.right <= preferred ? clamp(best.right - (trackWidth * 2) / 3) : clamp(best.left - trackWidth / 3);
}
