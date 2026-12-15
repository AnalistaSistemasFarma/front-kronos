import { describe, expect, it } from 'vitest';
import {
  countOutsideView,
  fitPxPerDay,
  fitRange,
  initialScrollLeft,
  isPortfolioZoom,
  MAX_FIT_PX_PER_DAY,
  MIN_FIT_PX_PER_DAY,
  PORTFOLIO_ZOOM_LABELS,
  PORTFOLIO_ZOOMS,
  portfolioTimelineGeometry,
  YEAR_PX_PER_DAY,
} from '../portfolio-timeline';
import { PX_POR_DIA } from '../cronograma-rules';

/*
 * Portfolio timeline zooms (2026-12-11): "Año" and "Todo", the fit-to-width range, the scroll on
 * open and the count of projects outside the view.
 */
const TODAY = '2026-12-11';
const finishedThisYear = [
  { start: '2026-01-12', end: '2026-03-20' },
  { start: '2026-04-01', end: '2026-06-30' },
  { start: '2026-09-15', end: '2026-11-28' },
];

describe('zoom options', () => {
  it('adds Año and Todo after Semana / Mes / Trimestre', () => {
    expect(PORTFOLIO_ZOOMS.map((z) => PORTFOLIO_ZOOM_LABELS[z])).toEqual(['Semana', 'Mes', 'Trimestre', 'Año', 'Todo']);
    expect(isPortfolioZoom('all')).toBe(true);
    expect(isPortfolioZoom('decade')).toBe(false);
  });
});

describe('fit range ("Todo")', () => {
  it('spans from the first start to the last end, rounded to whole months, and includes today', () => {
    expect(fitRange(finishedThisYear, TODAY)).toEqual({ from: '2026-01-01', to: '2026-12-31', days: 365 });
    // A project ending after today stretches the range.
    expect(fitRange([...finishedThisYear, { start: '2026-11-01', end: '2027-02-10' }], TODAY).to).toBe('2027-02-28');
    // Nothing visible: only the month of today.
    expect(fitRange([], TODAY)).toEqual({ from: '2026-12-01', to: '2026-12-31', days: 31 });
  });

  it('caps the range at ten years, keeping the most recent end', () => {
    const r = fitRange([{ start: '2001-01-01', end: '2026-12-31' }], TODAY);
    expect(r.to).toBe('2026-12-31');
    expect(r.days).toBeLessThanOrEqual(10 * 366);
    expect(r.from > '2016-01-01').toBe(true);
  });

  it('fits the days into the track width, within bounds', () => {
    expect(fitPxPerDay(365, 730)).toBe(2);
    expect(fitPxPerDay(3650, 200)).toBe(MIN_FIT_PX_PER_DAY);
    expect(fitPxPerDay(20, 2000)).toBe(MAX_FIT_PX_PER_DAY);
    // Not measured yet: the safe maximum.
    expect(fitPxPerDay(365, 0)).toBe(MAX_FIT_PX_PER_DAY);
  });

  it('"all" geometry: the whole content fits in the box, with quarter and month marks', () => {
    const g = portfolioTimelineGeometry(finishedThisYear, TODAY, 'all', 1000);
    expect(g.from).toBe('2026-01-01');
    expect(g.to).toBe('2026-12-31');
    expect(g.days * g.pxPerDay).toBeCloseTo(1000, 5);
    expect(g.majors.map((m) => m.etiqueta)).toEqual(['T1 2026', 'T2 2026', 'T3 2026', 'T4 2026']);
    expect(g.minors).toHaveLength(12);
    expect(g.minors[0].etiqueta).toBe('ene');
    // On a phone the months shrink to their initial.
    const phone = portfolioTimelineGeometry(finishedThisYear, TODAY, 'all', 210);
    expect(phone.minors[0].etiqueta).toBe('E');
  });

  it('"year" uses a fixed scale; week / month / quarter keep the task schedule scale', () => {
    const y = portfolioTimelineGeometry(finishedThisYear, TODAY, 'year', 300);
    expect(y.pxPerDay).toBe(YEAR_PX_PER_DAY);
    expect(y.from).toBe('2026-01-01');
    expect(y.minors.find((m) => m.fecha === '2026-12-01')?.etiqueta).toBe('dic');
    const m = portfolioTimelineGeometry(finishedThisYear, TODAY, 'mes', 300);
    expect(m.pxPerDay).toBe(PX_POR_DIA.mes);
    expect(m.from).toBe('2026-01-01');
  });
});

describe('view window', () => {
  const g = portfolioTimelineGeometry(finishedThisYear, TODAY, 'mes', 300);

  it('counts the projects whose bar is outside the visible window', () => {
    // At the far right (December) every finished bar is out of view.
    const right = g.days * g.pxPerDay - 300;
    expect(countOutsideView(finishedThisYear, g.from, g.pxPerDay, right, 300)).toBe(3);
    // At the very left only the January bar shows.
    expect(countOutsideView(finishedThisYear, g.from, g.pxPerDay, 0, 300)).toBe(2);
  });

  it('keeps today a third into the view when some bar shows there', () => {
    const spans = [...finishedThisYear, { start: '2026-11-15', end: '2027-01-15' }];
    const g2 = portfolioTimelineGeometry(spans, TODAY, 'mes', 300);
    const x = initialScrollLeft(spans, g2.from, g2.pxPerDay, TODAY, 300, g2.days * g2.pxPerDay);
    const xToday = (Date.UTC(2026, 11, 11) - Date.UTC(2026, 0, 1)) / 86_400_000;
    expect(x).toBe(Math.round(xToday * g2.pxPerDay + g2.pxPerDay / 2 - 100));
    expect(countOutsideView(spans, g2.from, g2.pxPerDay, x, 300)).toBeLessThan(spans.length);
  });

  it('scrolls to the nearest bar when none would be visible around today (only finished projects)', () => {
    const width = g.days * g.pxPerDay;
    const x = initialScrollLeft(finishedThisYear, g.from, g.pxPerDay, TODAY, 300, width);
    // The November bar is visible, ending at two thirds of the view.
    expect(countOutsideView(finishedThisYear, g.from, g.pxPerDay, x, 300)).toBeLessThan(3);
    const novEnd = ((Date.UTC(2026, 10, 28) - Date.UTC(2026, 0, 1)) / 86_400_000 + 1) * g.pxPerDay;
    expect(x).toBe(Math.round(novEnd - 200));
  });

  it('never scrolls below zero nor past the end', () => {
    expect(initialScrollLeft([], '2026-12-01', 12, '2026-12-02', 300, 200)).toBe(0);
    const far = [{ start: '2027-06-01', end: '2027-06-10' }];
    const x = initialScrollLeft(far, '2026-12-01', 12, '2026-12-02', 300, 1000);
    expect(x).toBe(700);
  });
});
