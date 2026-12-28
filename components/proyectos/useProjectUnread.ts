'use client';

import { useCallback, useEffect, useState } from 'react';
import { chatFetch } from '../../lib/chat/client';
import {
  EVENTO_ACTIVIDAD_PROYECTOS,
  EVENTO_PROYECTO_LEIDO,
  ICONO_PROYECTOS_ANTIRREBOTE_MS,
  type ItemNoLeidoDto,
} from '../../lib/proyectos/iconoHeader';
import { NO_UNREAD, summarizeUnread, type UnreadSummary } from '../../lib/proyectos/unread-summary';

const UNREAD_URL = '/api/proyectos/no-leidos';

/** Unread conversations of the projects. A failed load keeps the last known counts. */
export function useProjectUnread(enabled: boolean): { unread: UnreadSummary; markAllRead: () => Promise<boolean> } {
  const [unread, setUnread] = useState<UnreadSummary>(NO_UNREAD);
  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const load = async () => {
      try {
        const res = await chatFetch(`${UNREAD_URL}?detalle=1`);
        const body = res.ok ? ((await res.json()) as { items?: ItemNoLeidoDto[]; noLeidos?: number }) : null;
        if (cancelled || !Array.isArray(body?.items)) return;
        setUnread(summarizeUnread(body.items, body.noLeidos ?? 0));
      } catch {
        /* Offline: the badges keep the last known count. */
      }
    };
    const reload = () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => void load(), ICONO_PROYECTOS_ANTIRREBOTE_MS);
    };
    void load();
    window.addEventListener(EVENTO_ACTIVIDAD_PROYECTOS, reload);
    window.addEventListener(EVENTO_PROYECTO_LEIDO, reload);
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
      window.removeEventListener(EVENTO_ACTIVIDAD_PROYECTOS, reload);
      window.removeEventListener(EVENTO_PROYECTO_LEIDO, reload);
    };
  }, [enabled]);

  const markAllRead = useCallback(async () => {
    try {
      const res = await chatFetch(UNREAD_URL, { method: 'POST', body: JSON.stringify({ accion: 'leer-todo' }) });
      if (!res.ok) return false;
      setUnread(NO_UNREAD);
      // The number of the tab listens to this event and asks again.
      window.dispatchEvent(new CustomEvent(EVENTO_PROYECTO_LEIDO, { detail: {} }));
      return true;
    } catch {
      return false;
    }
  }, []);
  return { unread, markAllRead };
}
