import { describe, expect, it } from 'vitest';
import {
  LAST_QUERY_KEY,
  PORTFOLIO_PATH,
  mergePortfolioQuery,
  parsePortfolioState,
  portfolioListHref,
  readPortfolioScroll,
  scrollKeyOf,
  serializePortfolioState,
  writeLastListQuery,
  writePortfolioScroll,
  type PortfolioUrlState,
} from '../portfolio-state';
import { EMPTY_PORTFOLIO_FILTER } from '../schedule-rules';

/** In-memory storage; `broken` throws on every call, like a blocked sessionStorage. */
function memoryStorage(broken = false) {
  const m = new Map<string, string>();
  return {
    getItem: (k: string) => {
      if (broken) throw new Error('blocked');
      return m.has(k) ? m.get(k)! : null;
    },
    setItem: (k: string, v: string) => {
      if (broken) throw new Error('blocked');
      m.set(k, v);
    },
  };
}

const full: PortfolioUrlState = {
  view: 'timeline',
  zoom: 'all',
  scope: 'archived',
  search: 'Synerlink pagos',
  filter: { statuses: ['in_progress', 'on_hold'], healths: ['delayed'], companyId: 4, responsibleIds: ['u-1', 'u-2'], from: '2026-01-01', to: '2026-12-31', priorities: ['critical', 'none'] },
  sort: 'end',
};

describe('portfolio state in the URL', () => {
  it('round-trips every field through the query string', () => {
    const q = serializePortfolioState(full);
    const back = parsePortfolioState(new URLSearchParams(q));
    expect(back).toEqual(full);
  });

  it('the default view writes an empty query (plain list URL)', () => {
    const q = serializePortfolioState({ view: 'cards', zoom: 'mes', scope: 'active', search: '  ', filter: EMPTY_PORTFOLIO_FILTER });
    expect(q).toBe('');
    const back = parsePortfolioState(new URLSearchParams(''));
    expect(back).toEqual({ view: null, zoom: 'mes', scope: 'active', search: '', filter: EMPTY_PORTFOLIO_FILTER, sort: 'priority' });
    // The default order (priority) is not written either.
    expect(serializePortfolioState({ view: 'cards', zoom: 'mes', scope: 'active', search: '', filter: EMPTY_PORTFOLIO_FILTER, sort: 'priority' })).toBe('');
  });

  it('ignores malformed or unknown values instead of breaking', () => {
    const back = parsePortfolioState(
      new URLSearchParams('view=grid&zoom=decade&scope=x&status=in_progress,bogus,in_progress&health=nope&company=-3&from=2026-13&to=ayer')
    );
    expect(back.view).toBeNull();
    expect(back.zoom).toBe('mes');
    expect(back.scope).toBe('active');
    expect(back.filter).toEqual({ ...EMPTY_PORTFOLIO_FILTER, statuses: ['in_progress'] });
  });

  it('sort and priority filter (2026-12-11): kept in the URL, unknown values fall back', () => {
    const q = serializePortfolioState({ view: 'cards', zoom: 'mes', scope: 'active', search: '', filter: { ...EMPTY_PORTFOLIO_FILTER, priorities: ['high', 'low'] }, sort: 'progress' });
    expect(q).toBe('priority=high%2Clow&sort=progress');
    const back = parsePortfolioState(new URLSearchParams(q));
    expect(back.sort).toBe('progress');
    expect(back.filter.priorities).toEqual(['high', 'low']);
    const bad = parsePortfolioState(new URLSearchParams('sort=health&priority=urgent,none,none'));
    expect(bad.sort).toBe('priority');
    expect(bad.filter.priorities).toEqual(['none']);
  });

  it('keeps the keys that are not the portfolio\'s (e.g. nuevo=1)', () => {
    expect(serializePortfolioState(full, 'nuevo=1&zoom=semana')).toContain('nuevo=1');
    const merged = mergePortfolioQuery('zoom=all&view=timeline', 'nuevo=1&zoom=semana&q=old');
    const p = new URLSearchParams(merged);
    expect(p.get('nuevo')).toBe('1');
    expect(p.get('zoom')).toBe('all');
    expect(p.get('view')).toBe('timeline');
    expect(p.get('q')).toBeNull();
  });
});

describe('last list query for the "← Proyectos" links', () => {
  it('goes back to the list with the stored query', () => {
    const s = memoryStorage();
    expect(portfolioListHref(s)).toBe(PORTFOLIO_PATH);
    writeLastListQuery('view=timeline&zoom=all', s);
    expect(portfolioListHref(s)).toBe(`${PORTFOLIO_PATH}?view=timeline&zoom=all`);
  });

  it('ignores a stored value that is not a plain query', () => {
    const s = memoryStorage();
    s.setItem(LAST_QUERY_KEY, '//evil.example/?x=1');
    expect(portfolioListHref(s)).toBe(PORTFOLIO_PATH);
  });

  it('blocked or missing storage: plain list, no exception', () => {
    const s = memoryStorage(true);
    expect(() => writeLastListQuery('zoom=all', s)).not.toThrow();
    expect(portfolioListHref(s)).toBe(PORTFOLIO_PATH);
    expect(portfolioListHref(null)).toBe(PORTFOLIO_PATH);
  });
});

describe('scroll position per route in sessionStorage', () => {
  it('round-trips the list and timeline position under the route key', () => {
    const s = memoryStorage();
    const key = scrollKeyOf(PORTFOLIO_PATH, 'view=timeline&zoom=all');
    writePortfolioScroll(key, { top: 420.6, timelineLeft: 1310.2 }, s);
    expect(readPortfolioScroll(key, s)).toEqual({ top: 421, timelineLeft: 1310 });
    // Another view of the list keeps its own position.
    expect(readPortfolioScroll(scrollKeyOf(PORTFOLIO_PATH, ''), s)).toBeNull();
  });

  it('cards view: no timeline position', () => {
    const s = memoryStorage();
    const key = scrollKeyOf(PORTFOLIO_PATH, '');
    writePortfolioScroll(key, { top: 80, timelineLeft: null }, s);
    expect(readPortfolioScroll(key, s)).toEqual({ top: 80, timelineLeft: null });
  });

  it('corrupt value or blocked storage: null, no exception', () => {
    const s = memoryStorage();
    s.setItem('k', '{not json');
    expect(readPortfolioScroll('k', s)).toBeNull();
    s.setItem('k', JSON.stringify({ top: -5 }));
    expect(readPortfolioScroll('k', s)).toBeNull();
    const b = memoryStorage(true);
    expect(() => writePortfolioScroll('k', { top: 1, timelineLeft: 1 }, b)).not.toThrow();
    expect(readPortfolioScroll('k', b)).toBeNull();
  });
});
