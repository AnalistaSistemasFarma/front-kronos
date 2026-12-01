/**
 * Open-scope tasks for the assigned requests board (the "Todo lo abierto" button).
 *
 * Pure, framework-free helpers so the state rules can be unit tested:
 *   - fetch with one retry (small backoff) on network errors and gateway errors;
 *   - a latest-only loader: every new load aborts the previous one, and only the
 *     response of the newest load is applied (fast toggles cannot mix lists);
 *   - on error the caller keeps the previous list and shows the error;
 *   - the status filter forced when the button turns on is restored when it turns off.
 */
import type { ListFilters } from './listFilters';
import { stateGroup } from './listFilters';

export const OPEN_SCOPE_TASKS_URL = '/api/requests-general/activities-assigned?status=0&scope=open';
export const OPEN_SCOPE_RETRY_DELAY_MS = 800;

/** UI copy (Spanish): shown on top of the list when the open-scope load fails. */
export const OPEN_SCOPE_ERROR_MESSAGE =
  'No se pudieron cargar las tareas de Todo lo abierto. Se muestra la última lista disponible.';

export class OpenScopeHttpError extends Error {
  constructor(public readonly status: number) {
    super(`Failed to fetch open tasks (HTTP ${status})`);
    this.name = 'OpenScopeHttpError';
  }
}

export function isAbortError(err: unknown): boolean {
  return Boolean(err && typeof err === 'object' && (err as { name?: string }).name === 'AbortError');
}

/**
 * Transient failures worth one retry: the browser network error (fetch throws a TypeError,
 * e.g. after a connection reset), an ECONNRESET message, or a gateway status from the proxy.
 */
export function isRetryableError(err: unknown): boolean {
  if (isAbortError(err)) return false;
  if (err instanceof OpenScopeHttpError) return err.status === 502 || err.status === 503 || err.status === 504;
  if (err instanceof TypeError) return true;
  const message = err instanceof Error ? err.message : String(err ?? '');
  return /ECONNRESET|socket hang up|network/i.test(message);
}

type FetchLike = (input: string, init?: { signal?: AbortSignal }) => Promise<{
  ok: boolean;
  status: number;
  json: () => Promise<unknown>;
}>;

export type FetchOpenScopeOptions = {
  signal?: AbortSignal;
  fetchImpl?: FetchLike;
  retryDelayMs?: number;
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
};

function abortableSleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException('Aborted', 'AbortError'));
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new DOMException('Aborted', 'AbortError'));
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

/** Fetches the open-scope task list; retries once on a transient error. */
export async function fetchOpenScopeTasks<T = unknown>(options: FetchOpenScopeOptions = {}): Promise<T[]> {
  const {
    signal,
    fetchImpl = (input, init) => fetch(input, init),
    retryDelayMs = OPEN_SCOPE_RETRY_DELAY_MS,
    sleep = abortableSleep,
  } = options;
  const attempt = async (): Promise<T[]> => {
    const res = await fetchImpl(OPEN_SCOPE_TASKS_URL, { signal });
    if (!res.ok) throw new OpenScopeHttpError(res.status);
    const data = await res.json();
    return Array.isArray(data) ? (data as T[]) : [];
  };
  try {
    return await attempt();
  } catch (err) {
    if (!isRetryableError(err) || signal?.aborted) throw err;
    await sleep(retryDelayMs, signal);
    return attempt();
  }
}

export type LatestOnlyLoaderHandlers<T> = {
  load: (signal: AbortSignal) => Promise<T>;
  onData: (data: T) => void;
  onError: (err: unknown) => void;
  onLoadingChange?: (loading: boolean) => void;
};

/**
 * Runs loads so that only the newest one can apply its result. `run()` aborts the
 * previous load; `cancel()` aborts the current one and ignores any late response.
 */
export function createLatestOnlyLoader<T>(handlers: LatestOnlyLoaderHandlers<T>) {
  let seq = 0;
  let controller: AbortController | null = null;

  const cancel = () => {
    seq += 1;
    controller?.abort();
    controller = null;
    handlers.onLoadingChange?.(false);
  };

  const run = async ({ silent = false }: { silent?: boolean } = {}): Promise<void> => {
    controller?.abort();
    const current = new AbortController();
    controller = current;
    const id = ++seq;
    if (!silent) handlers.onLoadingChange?.(true);
    try {
      const data = await handlers.load(current.signal);
      if (id !== seq) return;
      handlers.onData(data);
    } catch (err) {
      if (id !== seq || isAbortError(err)) return;
      handlers.onError(err);
    } finally {
      if (id === seq) {
        controller = null;
        handlers.onLoadingChange?.(false);
      }
    }
  };

  return { run, cancel, isActive: () => controller !== null };
}

export type StatusSnapshot = Pick<ListFilters, 'status' | 'state'>;

/** Filters when the button turns on: "Pendientes", keeping an exact state only if it is pending. */
export function filtersForOpenAllOn(filters: ListFilters): ListFilters {
  return {
    ...filters,
    status: 'pending',
    state: filters.state && stateGroup(filters.state) === 'pending' ? filters.state : '',
  };
}

/**
 * Filters when the button turns off. If the user did not change the forced status while it
 * was on, the status from before is restored (or "Todos" when it is unknown, e.g. after the
 * page restored the button from the saved list state). A status the user chose is kept.
 */
export function filtersForOpenAllOff(filters: ListFilters, before: StatusSnapshot | null): ListFilters {
  if (filters.status !== 'pending') return filters;
  const restored = before ?? { status: 'all', state: '' };
  return { ...filters, status: restored.status, state: restored.state };
}
