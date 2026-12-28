'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { chatFetch } from '../../lib/chat/client';
import {
  EVENTO_ACTIVIDAD_PROYECTOS,
  EVENTO_PROYECTO_LEIDO,
  ICONO_PROYECTOS_ANTIRREBOTE_MS,
  type ItemNoLeidoDto,
} from '../../lib/proyectos/iconoHeader';
import { summarizeUnread, type UnreadSummary } from '../../lib/proyectos/unread-summary';

const UNREAD_URL = '/api/proyectos/no-leidos';
/** Activity never asks for the detail more often than this. */
const MIN_INTERVAL_MS = 30_000;

interface Detail {
  items: readonly ItemNoLeidoDto[];
  /** Conversations with new messages, also the ones without detail. */
  total: number;
}
const EMPTY: Detail = { items: [], total: 0 };

/** Unread conversations of the projects. A failed load keeps the last known counts. */
export function useProjectUnread(enabled: boolean): { unread: UnreadSummary; markAllRead: () => Promise<boolean> } {
  const [detail, setDetail] = useState<Detail>(EMPTY);
  const unread = useMemo(() => summarizeUnread(detail.items, detail.total), [detail]);
  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let loadedAt = 0;
    const load = async () => {
      timer = null;
      loadedAt = Date.now();
      try {
        const res = await chatFetch(`${UNREAD_URL}?detalle=1`);
        const body = res.ok ? ((await res.json()) as { items?: ItemNoLeidoDto[]; noLeidos?: number }) : null;
        if (cancelled || !Array.isArray(body?.items)) return;
        setDetail({ items: body.items, total: body.noLeidos ?? 0 });
      } catch {
        /* Offline: the badges keep the last known count. */
      }
    };
    const reload = () => {
      if (timer) return;
      timer = setTimeout(() => void load(), Math.max(ICONO_PROYECTOS_ANTIRREBOTE_MS, loadedAt + MIN_INTERVAL_MS - Date.now()));
    };
    // A conversation that was just read leaves the count at once, without a request.
    const onRead = (event: Event) => {
      const id = (event as CustomEvent<{ idConversation?: number }>).detail?.idConversation;
      setDetail((prev) => {
        const items = prev.items.filter((item) => item.idConversation !== id);
        return items.length === prev.items.length ? prev : { items, total: Math.max(0, prev.total - 1) };
      });
      reload();
    };
    void load();
    window.addEventListener(EVENTO_ACTIVIDAD_PROYECTOS, reload);
    window.addEventListener(EVENTO_PROYECTO_LEIDO, onRead);
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
      window.removeEventListener(EVENTO_ACTIVIDAD_PROYECTOS, reload);
      window.removeEventListener(EVENTO_PROYECTO_LEIDO, onRead);
    };
  }, [enabled]);

  const markAllRead = useCallback(async () => {
    try {
      const res = await chatFetch(UNREAD_URL, { method: 'POST', body: JSON.stringify({ accion: 'leer-todo' }) });
      if (!res.ok) return false;
      setDetail(EMPTY);
      // The number of the tab listens to this event and asks again.
      window.dispatchEvent(new CustomEvent(EVENTO_PROYECTO_LEIDO, { detail: {} }));
      return true;
    } catch {
      return false;
    }
  }, []);
  return { unread, markAllRead };
}
