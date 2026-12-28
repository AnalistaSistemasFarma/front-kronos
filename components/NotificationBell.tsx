'use client';

import { ActionIcon, Drawer, Indicator, Popover, Tooltip } from '@mantine/core';
import { IconBell, IconBellRinging } from '@tabler/icons-react';
import { useSession } from 'next-auth/react';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import toast from 'react-hot-toast';
import { usePushNotifications } from '../hooks/usePushNotifications';
import { usePhoneScreen } from '../hooks/usePhoneScreen';
import { isExternalNotificationPath } from '../lib/notifications/resolveNotificationTarget';
import { countLabel, groupByMatter, type BellNotification as Notification, type NotificationRow } from '../lib/notifications/notificationGroups';
import {
  BELL_BURST_LIMIT,
  bellSummaryToast,
  newBellNotifications,
  toastFromBellNotification,
} from '../lib/notifications/inAppToast';
import { showInAppToast } from '../lib/notifications/inAppToastStore';
import { playMessageTone } from '../lib/chat/message-sound';
import { popoverWidth } from '../lib/ui/popoverWidth';
import NotificationPanel, { type NotificationView } from './notifications/NotificationPanel';
import css from './notifications/notificationPanel.module.css';

const POLL_INTERVAL_MS = 30_000;
/** How long «Deshacer» stays: the read mark is sent when it ends. */
const UNDO_MS = 5_000;

/** Marked on screen and not sent yet. */
interface PendingRead {
  ids: number[];
  body: { ids: number[] } | { all: true; upTo: number };
  text: string;
}

function isAbortError(err: unknown): boolean {
  return err instanceof Error && err.name === 'AbortError';
}

async function apiFetch(input: string, init?: RequestInit): Promise<Response> {
  return fetch(input, {
    ...init,
    credentials: 'same-origin',
    cache: 'no-store',
    headers: {
      Accept: 'application/json',
      ...(init?.headers ?? {}),
    },
  });
}

export default function NotificationBell() {
  const { data: session, status } = useSession();
  const router = useRouter();
  const userEmail = session?.user?.email;
  const isAuthenticated = status === 'authenticated' && Boolean(userEmail);
  const { isSupported, isAvailable, isSubscribed, permission, loading: pushLoading, lastError, subscribe, unsubscribe } =
    usePushNotifications(userEmail);

  const phone = usePhoneScreen() === true;
  const [opened, setOpened] = useState(false);
  // Lista de NO leídas: es la que alimenta el polling recurrente y el badge.
  const [notifications, setNotifications] = useState<Notification[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [failed, setFailed] = useState(false);
  // Marked as read here: they leave the list at once, before the server knows.
  const [hiddenIds, setHiddenIds] = useState<ReadonlySet<number>>(new Set());
  const unread = useMemo(() => notifications.filter((n) => !hiddenIds.has(n.id)), [notifications, hiddenIds]);
  const unreadRows = useMemo(() => groupByMatter(unread), [unread]);
  const unreadCount = unread.length;
  // Sube cuando aumentan las no leídas: la campana vuelve a repicar (key del contenedor).
  const [ringKey, setRingKey] = useState(0);
  const prevUnreadRef = useRef(0);
  useEffect(() => {
    if (unreadCount > prevUnreadRef.current) setRingKey((k) => k + 1);
    prevUnreadRef.current = unreadCount;
  }, [unreadCount]);
  const [fetching, setFetching] = useState(false);
  const [mounted, setMounted] = useState(false);
  const abortRef = useRef<AbortController | null>(null);
  const fetchInFlightRef = useRef(false);
  // In-app notification cards (2026-11-24): highest unread id already seen, per user. null = the
  // first answer only sets the baseline, so the history does not pop up.
  const lastSeenRef = useRef<{ email: string | null | undefined; id: number | null }>({ email: null, id: null });

  // Vista activa en el dropdown y lista de leídas (se carga solo bajo demanda).
  const [view, setView] = useState<NotificationView>('unread');
  const [readNotifications, setReadNotifications] = useState<Notification[]>([]);
  const [readLoaded, setReadLoaded] = useState(false);
  const [readFailed, setReadFailed] = useState(false);
  const readRows = useMemo(() => groupByMatter(readNotifications), [readNotifications]);
  const [fetchingRead, setFetchingRead] = useState(false);
  const readAbortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    setMounted(true);
  }, []);

  // New unread notifications since the last poll become SynerLink cards (lib/notifications/inAppToast.ts).
  const announceNewNotifications = useCallback(
    (unread: Notification[]) => {
      if (lastSeenRef.current.email !== userEmail) lastSeenRef.current = { email: userEmail, id: null };
      const { fresh, lastSeenId } = newBellNotifications(lastSeenRef.current.id, unread);
      lastSeenRef.current.id = lastSeenId;
      if (fresh.length === 0) return;
      const cards = fresh.map(toastFromBellNotification);
      let shown = false;
      if (fresh.length > BELL_BURST_LIMIT) {
        shown = showInAppToast(
          bellSummaryToast(fresh.length, fresh[0].created_at, cards.some((c) => c.tone === 'urgent'))
        );
      } else {
        // Oldest first, so the newest ends on top.
        for (const card of [...cards].reverse()) shown = showInAppToast(card) || shown;
      }
      if (shown) playMessageTone();
    },
    [userEmail]
  );

  const fetchNotifications = useCallback(async () => {
    if (!isAuthenticated || typeof document === 'undefined') return;
    if (document.visibilityState === 'hidden') return;
    if (fetchInFlightRef.current) return;

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    fetchInFlightRef.current = true;
    setFetching(true);

    try {
      const res = await apiFetch('/api/notifications?status=unread', { signal: controller.signal });
      if (controller.signal.aborted) return;
      if (!res.ok) {
        setFailed(true);
        return;
      }

      const data = await res.json();
      if (controller.signal.aborted) return;

      setFailed(false);
      setLoaded(true);
      setNotifications(data.notifications || []);
      setHasMore(Boolean(data.hasMore));
      announceNewNotifications(data.notifications || []);
    } catch (err) {
      if (isAbortError(err) || controller.signal.aborted) return;
      setFailed(true);
    } finally {
      fetchInFlightRef.current = false;
      if (!controller.signal.aborted) {
        setFetching(false);
      }
    }
  }, [isAuthenticated, announceNewNotifications]);

  // Carga las leídas solo cuando el usuario lo pide (no entra en el polling).
  const fetchRead = useCallback(async () => {
    if (!isAuthenticated) return;

    readAbortRef.current?.abort();
    const controller = new AbortController();
    readAbortRef.current = controller;
    setFetchingRead(true);

    try {
      const res = await apiFetch('/api/notifications?status=read', { signal: controller.signal });
      if (controller.signal.aborted) return;
      if (!res.ok) {
        setReadFailed(true);
        return;
      }

      const data = await res.json();
      if (controller.signal.aborted) return;

      setReadFailed(false);
      setReadNotifications(data.notifications || []);
      setReadLoaded(true);
    } catch (err) {
      if (isAbortError(err) || controller.signal.aborted) return;
      setReadFailed(true);
    } finally {
      if (!controller.signal.aborted) {
        setFetchingRead(false);
      }
    }
  }, [isAuthenticated]);

  useEffect(() => {
    if (!isAuthenticated) return;

    const run = () => {
      void fetchNotifications();
    };

    const initialTimer = window.setTimeout(run, 4000);
    const interval = window.setInterval(() => {
      if (document.visibilityState !== 'visible') return;
      run();
    }, POLL_INTERVAL_MS);

    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        void fetchNotifications();
      }
    };
    const onRefresh = () => {
      void fetchNotifications();
    };
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('synerlink:notifications-refresh', onRefresh);

    return () => {
      window.clearTimeout(initialTimer);
      window.clearInterval(interval);
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('synerlink:notifications-refresh', onRefresh);
      abortRef.current?.abort();
    };
  }, [isAuthenticated, fetchNotifications]);

  useEffect(() => {
    if (opened && isAuthenticated) {
      // Siempre refresca las no leídas (mantiene el badge al día);
      // las leídas solo si esa es la vista activa y no se han cargado.
      void fetchNotifications();
      if (view === 'read' && !readLoaded) {
        void fetchRead();
      }
    }
  }, [opened, isAuthenticated, fetchNotifications, fetchRead, view, readLoaded]);

  useEffect(() => {
    return () => {
      readAbortRef.current?.abort();
    };
  }, []);

  const handleViewChange = useCallback(
    (nextView: NotificationView) => {
      setView(nextView);
      if (nextView === 'read' && !readLoaded) {
        void fetchRead();
      }
    },
    [readLoaded, fetchRead]
  );

  const navigateToDetail = useCallback(
    (path: string) => {
      if (isExternalNotificationPath(path)) {
        window.location.assign(path);
        return;
      }

      // Evitar que view-ticket reutilice otro caso guardado en sessionStorage
      if (path.includes('/process/help-desk/view-ticket')) {
        const match = path.match(/[?&]id=(\d+)/);
        if (match?.[1]) {
          const targetId = Number(match[1]);
          try {
            const stored = sessionStorage.getItem('selectedTicket');
            if (stored) {
              const parsed = JSON.parse(stored) as { id_case?: number };
              if (parsed.id_case !== targetId) {
                sessionStorage.removeItem('selectedTicket');
                sessionStorage.removeItem('ticketsList');
              }
            }
          } catch {
            sessionStorage.removeItem('selectedTicket');
            sessionStorage.removeItem('ticketsList');
          }
        }
      }

      router.push(path);
    },
    [router]
  );

  const prefetchDetail = useCallback(
    (path: string) => {
      if (!path || isExternalNotificationPath(path)) return;
      try {
        router.prefetch(path);
      } catch {
        /* prefetch best-effort */
      }
    },
    [router]
  );

  const hide = (ids: number[]) => setHiddenIds((prev) => new Set([...prev, ...ids]));
  const unhide = useCallback((ids: number[]) => {
    // Coming back is not news: the bell does not ring for it.
    prevUnreadRef.current = Infinity;
    setHiddenIds((prev) => new Set([...prev].filter((id) => !ids.includes(id))));
  }, []);

  const sendRead = useCallback(async (body: PendingRead['body']) => {
    const res = await apiFetch('/api/notifications/read', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      // Also when the page is closing.
      keepalive: true,
    });
    if (!res.ok) throw new Error('request failed');
  }, []);

  // «Deshacer»: the row leaves at once and the mark is sent when the time ends, or before if
  // another row is marked, the panel closes or the page goes away.
  const [undoText, setUndoText] = useState<string | null>(null);
  const pendingRef = useRef<{ read: PendingRead; timer: number } | null>(null);
  const viewRef = useRef(view);
  useEffect(() => {
    viewRef.current = view;
  }, [view]);

  const flushPending = useCallback(() => {
    const pending = pendingRef.current;
    if (!pending) return;
    pendingRef.current = null;
    window.clearTimeout(pending.timer);
    setUndoText(null);
    sendRead(pending.read.body).then(
      () => {
        setReadLoaded(false);
        if (viewRef.current === 'read') void fetchRead();
      },
      () => {
        unhide(pending.read.ids);
        toast.error('No se pudieron marcar las notificaciones. Intenta de nuevo.');
      }
    );
  }, [sendRead, unhide, fetchRead]);

  const markWithUndo = (read: PendingRead) => {
    flushPending();
    hide(read.ids);
    setUndoText(read.text);
    pendingRef.current = { read, timer: window.setTimeout(flushPending, UNDO_MS) };
  };

  const undo = () => {
    const pending = pendingRef.current;
    if (!pending) return;
    pendingRef.current = null;
    window.clearTimeout(pending.timer);
    setUndoText(null);
    unhide(pending.read.ids);
  };

  useEffect(() => {
    if (!opened) flushPending();
  }, [opened, flushPending]);
  useEffect(() => {
    window.addEventListener('pagehide', flushPending);
    return () => {
      window.removeEventListener('pagehide', flushPending);
      flushPending();
    };
  }, [flushPending]);

  const markRow = (row: NotificationRow) =>
    markWithUndo({
      ids: row.ids,
      body: { ids: row.ids },
      text: row.ids.length > 1 ? `${row.ids.length} avisos marcados como leídos` : 'Marcada como leída',
    });

  const markAll = () => {
    if (unread.length === 0) return;
    const ids = unread.map((n) => n.id);
    markWithUndo({ ids, body: { all: true, upTo: Math.max(...ids) }, text: 'Todas marcadas como leídas' });
  };

  const openRow = (row: NotificationRow) => {
    if (!row.path) return;
    // Navigate first; the mark goes in the background.
    setOpened(false);
    navigateToDetail(row.path);
    if (row.latest.read_at) return;
    hide(row.ids);
    setReadLoaded(false);
    sendRead({ ids: row.ids }).catch(() => unhide(row.ids));
  };

  const togglePush = async () => {
    if (permission === 'denied') {
      toast.error('Permiso de notificaciones denegado en el navegador.', { duration: 5000 });
      return;
    }
    if (isSubscribed) {
      const { ok, error } = await unsubscribe();
      if (ok) toast.success('Notificaciones push desactivadas');
      else toast.error(error || 'No se pudieron desactivar las notificaciones push');
    } else {
      const { ok, error } = await subscribe();
      if (ok) toast.success('Notificaciones push activadas');
      else
        toast.error(error || lastError || 'No se pudieron activar las notificaciones push', {
          duration: 7000,
        });
    }
  };

  if (!mounted || status === 'loading' || !isAuthenticated) {
    return (
      <ActionIcon variant='subtle' color='gray' aria-label='Notificaciones' disabled>
        <IconBell size={18} />
      </ActionIcon>
    );
  }

  const matters = countLabel(unreadRows.length, hasMore);
  const target = (
    <Indicator label={matters} size={16} disabled={unreadCount === 0} color='red' offset={4}>
      {/* Rings 3 times on load and each time a new notice arrives (ringKey restarts the animation),
          then stays still with the red number. The waves are their own spans outside the button:
          ActionIcon crops with overflow:hidden and uses ::before. Styles in globals.css. */}
      <span key={ringKey} className='notification-bell-wrap'>
        {unreadCount > 0 ? (
          <>
            <span className='notification-bell-wave' aria-hidden />
            <span className='notification-bell-wave notification-bell-wave--late' aria-hidden />
          </>
        ) : null}
        {/* A tap also counts as hover: without this the tooltip showed up behind the open panel. */}
        <Tooltip label='Notificaciones' withArrow disabled={opened || phone}>
          <ActionIcon
            variant='subtle'
            color='gray'
            onClick={() => setOpened((o) => !o)}
            aria-label={unreadCount > 0 ? `Notificaciones: ${matters} sin leer` : 'Notificaciones'}
          >
            {unreadCount > 0 ? (
              <IconBellRinging size={18} className='notification-bell-icon--ringing' />
            ) : (
              <IconBell size={18} />
            )}
          </ActionIcon>
        </Tooltip>
      </span>
    </Indicator>
  );

  const panel = (
    <NotificationPanel
      phone={phone}
      view={view}
      onView={handleViewChange}
      rows={view === 'unread' ? unreadRows : readRows}
      unreadRows={unreadRows.length}
      hasMore={hasMore}
      loading={view === 'unread' ? fetching || (!loaded && !failed) : fetchingRead || (!readLoaded && !readFailed)}
      failed={view === 'unread' ? failed : readFailed}
      onRetry={() => void (view === 'unread' ? fetchNotifications() : fetchRead())}
      onOpen={openRow}
      onPrefetch={prefetchDetail}
      onMark={markRow}
      onMarkAll={markAll}
      undoText={undoText}
      onUndo={undo}
      push={
        isSupported && isAvailable
          ? { subscribed: isSubscribed, blocked: permission === 'denied', loading: pushLoading, onToggle: () => void togglePush() }
          : null
      }
      onClose={() => setOpened(false)}
    />
  );

  if (phone) {
    return (
      <>
        {target}
        <Drawer.Root opened={opened} onClose={() => setOpened(false)} position='bottom'>
          <Drawer.Overlay />
          <Drawer.Content className={css.sheet} aria-label='Notificaciones'>
            <Drawer.Body className={css.sheetBody}>{panel}</Drawer.Body>
          </Drawer.Content>
        </Drawer.Root>
      </>
    );
  }

  return (
    <Popover opened={opened} onChange={setOpened} position='bottom-end' width={popoverWidth(400)} withArrow shadow='md'>
      <Popover.Target>{target}</Popover.Target>
      <Popover.Dropdown p={0} className='notification-bell-dropdown' aria-label='Notificaciones'>
        {panel}
      </Popover.Dropdown>
    </Popover>
  );
}
