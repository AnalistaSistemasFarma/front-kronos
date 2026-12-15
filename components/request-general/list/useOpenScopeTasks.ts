'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  OPEN_SCOPE_ERROR_MESSAGE,
  createLatestOnlyLoader,
  fetchOpenScopeTasks,
} from '@/lib/requests-general/openScopeTasks';

/**
 * Open-scope task list behind the "Todo lo abierto" button.
 *
 * - Loads when `enabled` turns on (with a loading state) and clears when it turns off.
 * - `refresh()` reloads silently while enabled (called by the 30 s auto refresh).
 * - On error the previous list stays and `error` holds a message for a visible banner;
 *   `retry()` loads again.
 * - Only the newest request applies its response; older ones are aborted.
 */
export function useOpenScopeTasks<T>(enabled: boolean) {
  const [tasks, setTasks] = useState<T[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loaderRef = useRef<ReturnType<typeof createLatestOnlyLoader<T[]>> | null>(null);
  if (loaderRef.current === null) {
    loaderRef.current = createLatestOnlyLoader<T[]>({
      load: (signal) => fetchOpenScopeTasks<T>({ signal }),
      onData: (data) => {
        setTasks(data);
        setError(null);
      },
      onError: (err) => {
        console.error('Error fetching open tasks:', err);
        setError(OPEN_SCOPE_ERROR_MESSAGE);
      },
      onLoadingChange: setLoading,
    });
  }

  const enabledRef = useRef(enabled);
  useEffect(() => {
    enabledRef.current = enabled;
    const loader = loaderRef.current!;
    if (enabled) {
      void loader.run();
    } else {
      loader.cancel();
      setTasks([]);
      setError(null);
    }
  }, [enabled]);

  useEffect(() => () => loaderRef.current?.cancel(), []);

  const refresh = useCallback(() => {
    if (enabledRef.current) void loaderRef.current!.run({ silent: true });
  }, []);

  const retry = useCallback(() => {
    if (enabledRef.current) void loaderRef.current!.run();
  }, []);

  return { tasks, loading, error, refresh, retry };
}
