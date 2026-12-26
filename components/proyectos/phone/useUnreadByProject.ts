'use client';

import { useEffect, useState } from 'react';
import { chatFetch } from '../../../lib/chat/client';
import {
  EVENTO_ACTIVIDAD_PROYECTOS,
  EVENTO_PROYECTO_LEIDO,
  ICONO_PROYECTOS_ANTIRREBOTE_MS,
  type ItemNoLeidoDto,
} from '../../../lib/proyectos/iconoHeader';

const NONE: ReadonlyMap<number, number> = new Map();

/** Unread messages of each project. The server details up to 30 conversations; a failure shows no badge. */
export function useUnreadByProject(enabled: boolean): ReadonlyMap<number, number> {
  const [unread, setUnread] = useState(NONE);
  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const load = async () => {
      try {
        const res = await chatFetch('/api/proyectos/no-leidos?detalle=1');
        const body = res.ok ? ((await res.json()) as { items?: ItemNoLeidoDto[] }) : null;
        if (cancelled || !Array.isArray(body?.items)) return;
        const next = new Map<number, number>();
        for (const item of body.items) next.set(item.idProject, (next.get(item.idProject) ?? 0) + item.noLeidos);
        setUnread(next);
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
  return unread;
}
