'use client';

import { useEffect, useRef } from 'react';
import { versionChanged, type VersionInfo } from '../../lib/my-dashboards/live';

export const VERSION_POLL_MS = 3_000;

/**
 * Live update of an open dashboard ("Editar con IA", 2026-12-10). There is no server push for
 * pages, so while the edit panel is open the page asks every 3 s for its CURRENT version (a light,
 * unaudited read: /api/my-dashboards/[id]/versions?current=1) and calls `onChange` when it moved
 * (agent save, own save in another tab, undo). Hidden tabs do not poll.
 */
export function useVersionWatch(pageId: string, enabled: boolean, onChange: (next: VersionInfo) => void): void {
  const lastRef = useRef<VersionInfo | null>(null);
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;

  useEffect(() => {
    lastRef.current = null;
  }, [pageId]);

  useEffect(() => {
    if (!enabled) return;
    let stopped = false;
    let timer = 0;
    let controller: AbortController | null = null;
    const tick = async () => {
      if (stopped) return;
      if (document.visibilityState !== 'hidden') {
        controller = new AbortController();
        try {
          const r = await fetch(`/api/my-dashboards/${encodeURIComponent(pageId)}/versions?current=1`, { cache: 'no-store', signal: controller.signal });
          if (r.ok) {
            const next = (await r.json()) as VersionInfo;
            if (versionChanged(lastRef.current, next)) onChangeRef.current(next);
            lastRef.current = next;
          }
        } catch {
          // Network hiccup or abort: try again on the next tick.
        }
      }
      if (!stopped) timer = window.setTimeout(() => void tick(), VERSION_POLL_MS);
    };
    void tick();
    return () => {
      stopped = true;
      controller?.abort();
      window.clearTimeout(timer);
    };
  }, [pageId, enabled]);
}
