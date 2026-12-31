import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({ pool: vi.fn() }));
vi.mock('../../mssqlPool', () => ({ sql: { Int: 'INT' }, withMssqlPool: m.pool }));

import { mayCelebrate, requestMayCelebrate } from '../celebrationMarker';

describe('mayCelebrate', () => {
  it('needs an exact «no» on every process', () => {
    expect(mayCelebrate([{ sgc_templates_only: false }, { sgc_templates_only: 0 }])).toBe(true);
    expect(mayCelebrate([{ sgc_templates_only: true }])).toBe(false);
    expect(mayCelebrate([{ sgc_templates_only: 1 }])).toBe(false);
    expect(mayCelebrate([{ sgc_templates_only: false }, { sgc_templates_only: true }])).toBe(false);
    expect(mayCelebrate([{ sgc_templates_only: false }, { sgc_templates_only: null }])).toBe(false);
    expect(mayCelebrate([{}])).toBe(false);
    expect(mayCelebrate([])).toBe(false);
  });
});

describe('requestMayCelebrate', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('does not read without a request', async () => {
    m.pool.mockClear();
    for (const id of [null, undefined, 'x', 0]) expect(await requestMayCelebrate(id)).toBe(false);
    expect(m.pool).not.toHaveBeenCalled();
  });

  it('gives up when the database is slow, so the close is answered', async () => {
    m.pool.mockReturnValue(new Promise(() => undefined));
    const answer = requestMayCelebrate(5, 12);
    await vi.advanceTimersByTimeAsync(1500);
    expect(await answer).toBe(false);
  });

  it('cancels the query that is late, and does not start it when the connection is the late one', async () => {
    const request = { input: vi.fn().mockReturnThis(), query: vi.fn(() => new Promise(() => undefined)), cancel: vi.fn() };
    m.pool.mockImplementation((work: (pool: unknown) => unknown) => work({ request: () => request }));
    const answer = requestMayCelebrate(5, 12);
    await vi.advanceTimersByTimeAsync(1500);
    expect(await answer).toBe(false);
    expect(request.cancel).toHaveBeenCalledTimes(1);

    request.query.mockClear();
    m.pool.mockImplementation(async (work: (pool: unknown) => unknown) => {
      await new Promise((resolve) => setTimeout(resolve, 2000));
      return work({ request: () => request });
    });
    const late = requestMayCelebrate(5, 12);
    await vi.advanceTimersByTimeAsync(2500);
    expect(await late).toBe(false);
    expect(request.query).not.toHaveBeenCalled();
  });

  it('a failure means no', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    m.pool.mockRejectedValue(new Error('down'));
    expect(await requestMayCelebrate(5)).toBe(false);
  });
});
