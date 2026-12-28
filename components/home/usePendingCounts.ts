'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { PendingCounts } from '../../lib/home/pendingCountsCache';

const TTL_MS = 2 * 60_000;

export type PendingCountsState = { status: 'loading' | 'error'; counts: null } | { status: 'ready'; counts: PendingCounts };

/**
 * Pending counts of the home page. They are asked for once the modules are on screen (`enabled`), when the
 * person comes back to the page, and on focus only when they are older than the server's own cache.
 */
export function usePendingCounts(enabled: boolean): PendingCountsState & { retry: () => void } {
  const [state, setState] = useState<PendingCountsState>({ status: 'loading', counts: null });
  const askedAt = useRef(0);
  const load = useCallback(async () => {
    askedAt.current = Date.now();
    try {
      const res = await fetch('/api/home/pending-counts', { credentials: 'same-origin', cache: 'no-store' });
      if (!res.ok) throw new Error(String(res.status));
      const counts = (await res.json()) as PendingCounts;
      setState({ status: 'ready', counts });
    } catch {
      // A failed refresh keeps the numbers that were on screen.
      setState((s) => (s.status === 'ready' ? s : { status: 'error', counts: null }));
    }
  }, []);
  useEffect(() => {
    if (!enabled) return;
    void load();
    const onVisible = () => {
      if (document.visibilityState === 'visible' && Date.now() - askedAt.current >= TTL_MS) void load();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [enabled, load]);
  const retry = useCallback(() => {
    setState({ status: 'loading', counts: null });
    void load();
  }, [load]);
  return { ...state, retry };
}
