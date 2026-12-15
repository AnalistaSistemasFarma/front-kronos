import { describe, expect, it, vi } from 'vitest';
import {
  OPEN_SCOPE_TASKS_URL,
  OpenScopeHttpError,
  createLatestOnlyLoader,
  fetchOpenScopeTasks,
  filtersForOpenAllOff,
  filtersForOpenAllOn,
  isRetryableError,
} from '../openScopeTasks';
import { EMPTY_LIST_FILTERS } from '../listFilters';

const okResponse = (data: unknown) => ({ ok: true, status: 200, json: async () => data });
const statusResponse = (status: number) => ({ ok: false, status, json: async () => ({}) });
const noSleep = vi.fn(async () => {});

function deferred<T>() {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe('isRetryableError', () => {
  it('retries network errors and gateway statuses only', () => {
    expect(isRetryableError(new TypeError('Failed to fetch'))).toBe(true);
    expect(isRetryableError(new Error('read ECONNRESET'))).toBe(true);
    expect(isRetryableError(new OpenScopeHttpError(502))).toBe(true);
    expect(isRetryableError(new OpenScopeHttpError(504))).toBe(true);
    expect(isRetryableError(new OpenScopeHttpError(500))).toBe(false);
    expect(isRetryableError(new OpenScopeHttpError(401))).toBe(false);
    expect(isRetryableError(new DOMException('Aborted', 'AbortError'))).toBe(false);
  });
});

describe('fetchOpenScopeTasks', () => {
  it('calls the open-scope endpoint and returns the array', async () => {
    const fetchImpl = vi.fn(async () => okResponse([{ id: 1 }]));
    await expect(fetchOpenScopeTasks({ fetchImpl, sleep: noSleep })).resolves.toEqual([{ id: 1 }]);
    expect(fetchImpl).toHaveBeenCalledWith(OPEN_SCOPE_TASKS_URL, expect.any(Object));
  });

  it('returns [] when the body is not an array', async () => {
    const fetchImpl = vi.fn(async () => okResponse({ error: 'x' }));
    await expect(fetchOpenScopeTasks({ fetchImpl, sleep: noSleep })).resolves.toEqual([]);
  });

  it('retries once after a connection reset', async () => {
    const fetchImpl = vi
      .fn()
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockResolvedValueOnce(okResponse([{ id: 2 }]));
    const sleep = vi.fn(async () => {});
    await expect(fetchOpenScopeTasks({ fetchImpl, sleep, retryDelayMs: 50 })).resolves.toEqual([{ id: 2 }]);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(sleep).toHaveBeenCalledWith(50, undefined);
  });

  it('fails after the single retry', async () => {
    const fetchImpl = vi.fn(async () => statusResponse(502));
    await expect(fetchOpenScopeTasks({ fetchImpl, sleep: noSleep })).rejects.toBeInstanceOf(OpenScopeHttpError);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it('does not retry a server error that is not transient', async () => {
    const fetchImpl = vi.fn(async () => statusResponse(500));
    await expect(fetchOpenScopeTasks({ fetchImpl, sleep: noSleep })).rejects.toThrow('HTTP 500');
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('does not retry when the request was aborted', async () => {
    const controller = new AbortController();
    controller.abort();
    const fetchImpl = vi.fn().mockRejectedValue(new TypeError('Failed to fetch'));
    await expect(fetchOpenScopeTasks({ fetchImpl, sleep: noSleep, signal: controller.signal })).rejects.toThrow();
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });
});

describe('createLatestOnlyLoader', () => {
  it('applies only the newest response and aborts the previous request', async () => {
    const first = deferred<number[]>();
    const second = deferred<number[]>();
    const signals: AbortSignal[] = [];
    const queue = [first, second];
    const onData = vi.fn();
    const onError = vi.fn();
    const loader = createLatestOnlyLoader<number[]>({
      load: (signal) => {
        signals.push(signal);
        return queue.shift()!.promise;
      },
      onData,
      onError,
    });
    const p1 = loader.run();
    const p2 = loader.run();
    expect(signals[0].aborted).toBe(true);
    second.resolve([2]);
    first.resolve([1]);
    await Promise.all([p1, p2]);
    expect(onData).toHaveBeenCalledTimes(1);
    expect(onData).toHaveBeenCalledWith([2]);
    expect(onError).not.toHaveBeenCalled();
  });

  it('ignores a late response after cancel (button turned off)', async () => {
    const pending = deferred<number[]>();
    const onData = vi.fn();
    const onLoadingChange = vi.fn();
    const loader = createLatestOnlyLoader<number[]>({ load: () => pending.promise, onData, onError: vi.fn(), onLoadingChange });
    const p = loader.run();
    expect(onLoadingChange).toHaveBeenLastCalledWith(true);
    loader.cancel();
    expect(onLoadingChange).toHaveBeenLastCalledWith(false);
    pending.resolve([9]);
    await p;
    expect(onData).not.toHaveBeenCalled();
  });

  it('reports errors (the caller keeps the previous list) but never abort errors', async () => {
    const onData = vi.fn();
    const onError = vi.fn();
    const loader = createLatestOnlyLoader<number[]>({
      load: async () => {
        throw new OpenScopeHttpError(502);
      },
      onData,
      onError,
    });
    await loader.run();
    expect(onError).toHaveBeenCalledTimes(1);
    expect(onData).not.toHaveBeenCalled();

    const aborting = createLatestOnlyLoader<number[]>({
      load: async () => {
        throw new DOMException('Aborted', 'AbortError');
      },
      onData,
      onError,
    });
    await aborting.run();
    expect(onError).toHaveBeenCalledTimes(1);
  });

  it('a silent refresh does not turn the loading state on', async () => {
    const onLoadingChange = vi.fn();
    const loader = createLatestOnlyLoader<number[]>({
      load: async () => [1],
      onData: vi.fn(),
      onError: vi.fn(),
      onLoadingChange,
    });
    await loader.run({ silent: true });
    expect(onLoadingChange).not.toHaveBeenCalledWith(true);
    expect(onLoadingChange).toHaveBeenLastCalledWith(false);
  });
});

describe('open-all status filter', () => {
  it('turning on forces "pending" and drops a non-pending exact state', () => {
    const on = filtersForOpenAllOn({ ...EMPTY_LIST_FILTERS, status: 'done', state: '2', company: '3' });
    expect(on).toMatchObject({ status: 'pending', state: '', company: '3' });
  });

  it('turning on keeps a pending exact state', () => {
    const on = filtersForOpenAllOn({ ...EMPTY_LIST_FILTERS, status: 'pending', state: '1' });
    expect(on).toMatchObject({ status: 'pending', state: '1' });
  });

  it('turning off restores the previous status', () => {
    const before = { status: 'done' as const, state: '2' };
    const on = filtersForOpenAllOn({ ...EMPTY_LIST_FILTERS, ...before });
    expect(filtersForOpenAllOff(on, before)).toMatchObject(before);
  });

  it('turning off without a snapshot goes back to all statuses', () => {
    const on = filtersForOpenAllOn(EMPTY_LIST_FILTERS);
    expect(filtersForOpenAllOff(on, null)).toMatchObject({ status: 'all', state: '' });
  });

  it('turning off keeps a status the user chose while it was on', () => {
    const changed = { ...EMPTY_LIST_FILTERS, status: 'returned' as const };
    expect(filtersForOpenAllOff(changed, { status: 'all', state: '' })).toEqual(changed);
  });
});
