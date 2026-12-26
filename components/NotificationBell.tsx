'use client';

import {
  ActionIcon,
  Badge,
  Group,
  Indicator,
  Popover,
  ScrollArea,
  SegmentedControl,
  Switch,
  Text,
  ThemeIcon,
  Tooltip,
  UnstyledButton,
  Loader,
} from '@mantine/core';
import {
  IconBell,
  IconBellRinging,
  IconCheck,
  IconChevronRight,
  IconClipboardList,
  IconListCheck,
  IconShieldCheck,
  IconSignature,
  IconTicket,
} from '@tabler/icons-react';
import { useSession } from 'next-auth/react';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useRef, useState } from 'react';
import toast from 'react-hot-toast';
import { usePushNotifications } from '../hooks/usePushNotifications';
import {
  getNotificationActionLabel,
  inferNotificationPath,
  isExternalNotificationPath,
} from '../lib/notifications/resolveNotificationTarget';
import { notificationKind, type NotificationKind } from '../lib/notifications/notificationKind';
import {
  BELL_BURST_LIMIT,
  bellSummaryToast,
  newBellNotifications,
  toastFromBellNotification,
} from '../lib/notifications/inAppToast';
import { showInAppToast } from '../lib/notifications/inAppToastStore';
import { playMessageTone } from '../lib/chat/message-sound';
import { BREAK_LONG_WORDS, popoverListHeight, popoverWidth } from '../lib/ui/popoverWidth';
import css from './notificationBell.module.css';

interface Notification {
  id: number;
  title: string;
  body: string;
  url: string | null;
  read_at: string | null;
  created_at: string;
}

const POLL_INTERVAL_MS = 30_000;

function formatRelative(date: string) {
  const diff = Date.now() - new Date(date).getTime();
  const min = Math.floor(diff / 60_000);
  if (min < 1) return 'Ahora';
  if (min < 60) return `Hace ${min} min`;
  const hr = Math.floor(min / 60);
  if (hr < 24) return `Hace ${hr} h`;
  const days = Math.floor(hr / 24);
  if (days < 7) return `Hace ${days} d`;
  return new Date(date).toLocaleDateString('es-CO');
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

/** Ícono por tipo (2026-11-11): firma y validación con distintivo propio (lib/notifications/notificationKind.ts). */
const KIND_ICON: Record<NotificationKind, typeof IconClipboardList> = {
  validacion: IconShieldCheck,
  firma: IconSignature,
  ticket: IconTicket,
  actividad: IconListCheck,
  general: IconClipboardList,
};

export default function NotificationBell() {
  const { data: session, status } = useSession();
  const router = useRouter();
  const userEmail = session?.user?.email;
  const isAuthenticated = status === 'authenticated' && Boolean(userEmail);
  const { isSupported, isAvailable, isSubscribed, permission, loading: pushLoading, lastError, subscribe, unsubscribe } =
    usePushNotifications(userEmail);

  const [opened, setOpened] = useState(false);
  // Lista de NO leídas: es la que alimenta el polling recurrente y el badge.
  const [notifications, setNotifications] = useState<Notification[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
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
  const [view, setView] = useState<'unread' | 'read'>('unread');
  const [readNotifications, setReadNotifications] = useState<Notification[]>([]);
  const [readLoaded, setReadLoaded] = useState(false);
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
      if (!res.ok) return;

      const data = await res.json();
      if (controller.signal.aborted) return;

      setNotifications(data.notifications || []);
      setUnreadCount(data.unreadCount || 0);
      announceNewNotifications(data.notifications || []);
    } catch (err) {
      if (isAbortError(err) || controller.signal.aborted) return;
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
      if (!res.ok) return;

      const data = await res.json();
      if (controller.signal.aborted) return;

      setReadNotifications(data.notifications || []);
      setReadLoaded(true);
    } catch (err) {
      if (isAbortError(err) || controller.signal.aborted) return;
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
    (next: string) => {
      const nextView = next === 'read' ? 'read' : 'unread';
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

  const handleClick = (n: Notification) => {
    const detailPath = inferNotificationPath(n);

    if (!detailPath) {
      toast.error('No hay enlace de detalle para esta notificación.');
      return;
    }

    // Navegar primero; marcar leída en segundo plano (no esperar red).
    setOpened(false);
    navigateToDetail(detailPath);

    if (!n.read_at) {
      setNotifications((prev) => prev.filter((x) => x.id !== n.id));
      setUnreadCount((c) => Math.max(0, c - 1));
      setReadLoaded(false);
      void apiFetch('/api/notifications/read', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: n.id }),
      }).catch(() => {
        /* la UI ya avanzó; el próximo poll corrige el contador si falló */
      });
    }
  };

  const markAllRead = async () => {
    try {
      const res = await apiFetch('/api/notifications/read', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ all: true }),
      });
      if (!res.ok) throw new Error('request failed');
    } catch {
      toast.error('No se pudieron marcar las notificaciones. Intenta de nuevo.');
      return;
    }
    // Todas pasan a leídas: se vacía la lista de no leídas y se invalida la de leídas.
    setNotifications([]);
    setUnreadCount(0);
    setReadLoaded(false);
    if (view === 'read') {
      void fetchRead();
    }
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

  return (
    <Popover
      opened={opened}
      onChange={setOpened}
      position='bottom-end'
      width={popoverWidth(400)}
      withArrow
      // On phones the panel takes the whole width and its arrow would point at another icon.
      classNames={{ arrow: 'max-md:hidden' }}
      shadow='md'
    >
      <Popover.Target>
        <Indicator
          label={unreadCount > 99 ? '99+' : unreadCount}
          size={16}
          disabled={unreadCount === 0}
          color='red'
          offset={4}
        >
          {/* Repica 3 veces al cargar y cada vez que llega una nueva (ringKey reinicia la animación);
              luego queda quieta con el número rojo. Ondas en spans propios, fuera del botón
              (ActionIcon recorta con overflow:hidden y usa ::before). Estilos en globals.css. */}
          <span key={ringKey} className='notification-bell-wrap'>
            {unreadCount > 0 ? (
              <>
                <span className='notification-bell-wave' aria-hidden />
                <span className='notification-bell-wave notification-bell-wave--late' aria-hidden />
              </>
            ) : null}
            <Tooltip label='Notificaciones' withArrow>
              <ActionIcon
                variant='subtle'
                color='gray'
                onClick={() => setOpened((o) => !o)}
                aria-label={unreadCount > 0 ? `Notificaciones: ${unreadCount} sin leer` : 'Notificaciones'}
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
      </Popover.Target>
      <Popover.Dropdown p={0} className='notification-bell-dropdown'>
        <div className='notification-bell-header border-b border-[var(--app-border)]'>
          <Group justify='space-between' px='md' pt='sm'>
            <Text size='sm' fw={600} className='notification-bell-text'>
              Notificaciones
            </Text>
            {view === 'unread' && unreadCount > 0 && (
              <UnstyledButton onClick={markAllRead} className={css.markAll}>
                <Group gap={4}>
                  <IconCheck size={14} className='notification-bell-accent' />
                  <Text size='xs' className='notification-bell-accent' fw={600}>
                    Marcar todas
                  </Text>
                </Group>
              </UnstyledButton>
            )}
          </Group>
          <SegmentedControl
            className={css.views}
            fullWidth
            size='xs'
            mt='sm'
            mx='md'
            mb='sm'
            value={view}
            onChange={handleViewChange}
            data={[
              { value: 'unread', label: unreadCount > 0 ? `No leídas (${unreadCount})` : 'No leídas' },
              { value: 'read', label: 'Leídas' },
            ]}
          />
        </div>

        <ScrollArea.Autosize style={BREAK_LONG_WORDS} mah={popoverListHeight(420, 240)}>
          {view === 'unread' ? (
            fetching && notifications.length === 0 ? (
              <Group justify='center' py='xl'>
                <Loader size='sm' />
              </Group>
            ) : notifications.length === 0 ? (
              <Text size='sm' ta='center' py='xl' className='notification-bell-text-muted'>
                No tienes notificaciones sin leer
              </Text>
            ) : (
              <ul className='list-none m-0 p-0'>
                {notifications.map((n) => (
                  <NotificationRow
                    key={n.id}
                    notification={n}
                    onOpen={handleClick}
                    onPrefetch={prefetchDetail}
                  />
                ))}
              </ul>
            )
          ) : fetchingRead && readNotifications.length === 0 ? (
            <Group justify='center' py='xl'>
              <Loader size='sm' />
            </Group>
          ) : readNotifications.length === 0 ? (
            <Text size='sm' ta='center' py='xl' className='notification-bell-text-muted'>
              No tienes notificaciones leídas
            </Text>
          ) : (
            <ul className='list-none m-0 p-0'>
              {readNotifications.map((n) => (
                <NotificationRow
                  key={n.id}
                  notification={n}
                  onOpen={handleClick}
                  onPrefetch={prefetchDetail}
                />
              ))}
            </ul>
          )}
        </ScrollArea.Autosize>

        {isSupported && isAvailable && (
          <Group
            justify='space-between'
            px='md'
            py='sm'
            className='notification-bell-footer border-t border-[var(--app-border)]'
          >
            <Text size='xs' className='notification-bell-text' fw={500}>
              Notificaciones push
            </Text>
            <Switch
              className={css.push}
              aria-label='Notificaciones push'
              size='sm'
              checked={isSubscribed}
              onChange={togglePush}
              disabled={pushLoading || permission === 'denied'}
            />
          </Group>
        )}
      </Popover.Dropdown>
    </Popover>
  );
}

function NotificationRow({
  notification: n,
  onOpen,
  onPrefetch,
}: {
  notification: Notification;
  onOpen: (n: Notification) => void;
  onPrefetch?: (path: string) => void;
}) {
  const detailPath = inferNotificationPath(n);
  const actionLabel = getNotificationActionLabel(detailPath, n.title);
  const kind = notificationKind(n.title, detailPath);
  const Icon = KIND_ICON[kind.kind];
  const isUnread = !n.read_at;
  // Firma y validación conservan su color aunque estén leídas; las demás, gris al leerlas (como antes).
  const hasOwnColor = kind.label !== null;
  const hasLink = Boolean(detailPath);

  return (
    <li>
      <UnstyledButton
        onClick={() => onOpen(n)}
        onMouseEnter={() => {
          if (detailPath) onPrefetch?.(detailPath);
        }}
        onFocus={() => {
          if (detailPath) onPrefetch?.(detailPath);
        }}
        disabled={!hasLink}
        w='100%'
        aria-label={hasLink ? `${actionLabel}: ${n.title}` : n.title}
        style={{
          display: 'block',
          opacity: hasLink ? 1 : 0.72,
          cursor: hasLink ? 'pointer' : 'default',
        }}
      >
        <Group
          gap='sm'
          wrap='nowrap'
          align='flex-start'
          px='md'
          py='sm'
          className={[
            'notification-bell-row',
            'border-b',
            'border-[var(--app-border)]',
            'transition-colors',
            isUnread ? 'notification-bell-row--unread' : '',
            hasLink ? 'notification-bell-row--interactive' : '',
          ]
            .filter(Boolean)
            .join(' ')}
        >
          <ThemeIcon
            size={36}
            radius='md'
            variant={isUnread || hasOwnColor ? 'light' : 'default'}
            color={isUnread || hasOwnColor ? kind.color : 'gray'}
            aria-hidden
            style={{ flexShrink: 0 }}
          >
            <Icon size={18} />
          </ThemeIcon>

          <div style={{ flex: 1, minWidth: 0 }}>
            <Group gap={6} wrap='nowrap' mb={2}>
              {isUnread ? (
                <Badge size='xs' variant='dot' color='blue'>
                  Nueva
                </Badge>
              ) : null}
              <Text
                size='sm'
                fw={600}
                lineClamp={1}
                style={{ flex: 1 }}
                className='notification-bell-text'
              >
                {n.title}
              </Text>
            </Group>
            <Text size='xs' lineClamp={2} className='notification-bell-text-muted'>
              {n.body}
            </Text>
            <Group gap={6} mt={6} wrap='nowrap'>
              {kind.label ? (
                <Badge size='xs' variant='light' color={kind.color} radius='xl' style={{ flexShrink: 0 }}>
                  {kind.label}
                </Badge>
              ) : null}
              <Text size='xs' className='notification-bell-text-muted'>
                {formatRelative(n.created_at)}
              </Text>
              {hasLink ? (
                <>
                  <Text size='xs' className='notification-bell-text-muted'>
                    ·
                  </Text>
                  <Text size='xs' fw={600} lineClamp={1} className='notification-bell-accent'>
                    {actionLabel}
                  </Text>
                </>
              ) : null}
            </Group>
          </div>

          {hasLink ? (
            <ThemeIcon size='sm' variant='transparent' color='gray' style={{ flexShrink: 0, marginTop: 4 }}>
              <IconChevronRight size={16} />
            </ThemeIcon>
          ) : null}
        </Group>
      </UnstyledButton>
    </li>
  );
}