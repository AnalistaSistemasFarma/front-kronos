'use client';

/**
 * Idle timeout in the browser (2026-12-10, URS VIS / 21 CFR Part 11).
 *
 *   - Real activity (keyboard, mouse, touch, scroll) in ANY tab counts for all tabs: the last
 *     activity time lives in localStorage and every tab reads it.
 *   - At most one heartbeat per minute (shared by the tabs) tells the server about the activity
 *     (POST /api/auth/session with data.activity): the server enforces the same limit, so
 *     background polling alone does not keep a session alive.
 *   - N seconds before the limit a warning offers "Seguir conectado". At the limit the session
 *     closes and every open tab goes to the login page with the reason.
 *   - The absolute limit (hours since the sign-in) closes the session the same way.
 * Settings: Administration -> Users -> Security. idle_timeout_minutes = 0 turns it off.
 *
 * Keep-alive routes (2026-12-15, lib/auth/account-security/keep-alive-routes.ts): screens left open
 * 24/7 count as activity while open and send their own silent heartbeat once a minute (marked
 * with the path), so neither the browser nor the server closes the session there. The server may
 * also renew the absolute limit from that heartbeat (SESSION_KEEP_ALIVE_RENEWS_ABSOLUTE).
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { usePathname } from 'next/navigation';
import { getCsrfToken, signOut, useSession } from 'next-auth/react';
import { closeMailCache } from '../../lib/correo/mailClientCache';
import { signedOutUrl } from '../../lib/agent-app/signed-out-url';
import { clearStoredFont } from '../../lib/theme/fontPaint';
import { Button, Group, Modal, Stack, Text } from '@mantine/core';
import { IconClockPause } from '@tabler/icons-react';
import { ACTIVITY_HEARTBEAT_MS, type SessionExpiryReason } from '@/lib/auth/account-security/session-policy';
import { hasActivityHold } from '@/lib/auth/account-security/activity-hold';
import { finishMeetingRecordingForLogout } from '@/lib/meeting-recorder/recorder-browser';
import { guardTick, isKeepAlivePath } from '@/lib/auth/account-security/keep-alive-routes';

const LAST_ACTIVITY_KEY = 'synerlink.session.lastActivity';
const LAST_HEARTBEAT_KEY = 'synerlink.session.lastHeartbeat';
const LOGOUT_KEY = 'synerlink.session.logout';
const LAST_KEEP_ALIVE_KEY = 'synerlink.session.lastKeepAlive';
/** Absolute end renewed by a keep-alive heartbeat, shared so the other tabs do not log out early. */
const RENEWED_ABSOLUTE_KEY = 'synerlink.session.renewedAbsoluteEnd';
const ACTIVITY_EVENTS = ['pointerdown', 'keydown', 'touchstart', 'wheel', 'scroll', 'mousemove'] as const;
/** Passive movement does not dismiss the warning: only a click, a key or the button. */
const PASSIVE_EVENTS = new Set(['mousemove', 'scroll', 'wheel']);

function readNumber(key: string): number {
  try {
    const value = Number(window.localStorage.getItem(key));
    return Number.isFinite(value) ? value : 0;
  } catch {
    return 0;
  }
}

function writeNumber(key: string, value: number) {
  try {
    window.localStorage.setItem(key, String(value));
  } catch {
    /* private mode: this tab still works with its own memory */
  }
}

/** Sends the activity heartbeat; returns the renewed absolute end when the server sends one. */
async function sendHeartbeat(keepAlivePath: string | null = null): Promise<number | null> {
  try {
    const csrfToken = await getCsrfToken();
    if (!csrfToken) return null;
    // Raw POST (not useSession().update) so the pages do not re-render every minute.
    const response = await fetch('/api/auth/session', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ csrfToken, data: keepAlivePath ? { activity: true, keepAlivePath } : { activity: true } }),
      credentials: 'same-origin',
      keepalive: true,
    });
    if (!keepAlivePath || !response.ok) return null;
    const body = (await response.json().catch(() => null)) as { security?: { absoluteExpiresAt?: unknown } } | null;
    const value = body?.security?.absoluteExpiresAt;
    return typeof value === 'number' && Number.isFinite(value) ? value : null;
  } catch {
    /* the next activity retries */
    return null;
  }
}

export default function IdleSessionGuard() {
  const { data: session, status } = useSession();
  const idleTimeoutMinutes = session?.security?.idleTimeoutMinutes ?? 0;
  const idleWarningSeconds = session?.security?.idleWarningSeconds ?? 60;
  const sessionAbsoluteExpiresAt = session?.security?.absoluteExpiresAt ?? null;
  const keepAlivePaths = session?.security?.keepAlivePaths;
  const keepAliveRenewsAbsolute = session?.security?.keepAliveRenewsAbsolute ?? false;
  const active = status === 'authenticated';
  const pathname = usePathname();
  const keepAlive = active && isKeepAlivePath(pathname, keepAlivePaths ?? []);

  const [secondsLeft, setSecondsLeft] = useState<number | null>(null);
  const lastActivityRef = useRef(0);
  const warningRef = useRef(false);
  const loggingOutRef = useRef(false);
  const keepAliveRef = useRef<string | null>(null);
  useEffect(() => {
    keepAliveRef.current = keepAlive ? pathname : null;
  }, [keepAlive, pathname]);

  const logout = useCallback((reason: SessionExpiryReason, propagate = true) => {
    if (loggingOutRef.current) return;
    loggingOutRef.current = true;
    if (propagate) {
      try {
        window.localStorage.setItem(LOGOUT_KEY, JSON.stringify({ reason, at: Date.now() }));
      } catch {
        /* other tabs still notice through NextAuth's session broadcast */
      }
    }
    closeMailCache();
    clearStoredFont();
    // A meeting being recorded is closed first, while the session can still upload its audio.
    void finishMeetingRecordingForLogout().then(() => signOut({ callbackUrl: signedOutUrl(reason, window.location) }));
  }, []);

  const markActivity = useCallback((force = false) => {
    const now = Date.now();
    lastActivityRef.current = now;
    writeNumber(LAST_ACTIVITY_KEY, now);
    const keepAlivePath = keepAliveRef.current;
    if (keepAlivePath) {
      // Own throttle: other tabs' heartbeats do not carry the keep-alive path.
      if (force || now - readNumber(LAST_KEEP_ALIVE_KEY) >= ACTIVITY_HEARTBEAT_MS) {
        writeNumber(LAST_KEEP_ALIVE_KEY, now);
        writeNumber(LAST_HEARTBEAT_KEY, now);
        void sendHeartbeat(keepAlivePath).then((renewed) => {
          // The session from useSession is not refetched: keep the renewed end for every tab.
          if (renewed !== null && renewed > readNumber(RENEWED_ABSOLUTE_KEY)) writeNumber(RENEWED_ABSOLUTE_KEY, renewed);
        });
      }
      return;
    }
    if (force || now - readNumber(LAST_HEARTBEAT_KEY) >= ACTIVITY_HEARTBEAT_MS) {
      writeNumber(LAST_HEARTBEAT_KEY, now);
      void sendHeartbeat();
    }
  }, []);

  // Activity listeners (only while the idle timeout is on).
  useEffect(() => {
    if (!active || idleTimeoutMinutes <= 0) return;
    loggingOutRef.current = false;
    markActivity();
    let lastEventAt = 0;
    const onActivity = (event: Event) => {
      if (warningRef.current && PASSIVE_EVENTS.has(event.type)) return;
      const now = Date.now();
      if (now - lastEventAt < 2_000) return;
      lastEventAt = now;
      markActivity();
    };
    for (const type of ACTIVITY_EVENTS) window.addEventListener(type, onActivity, { passive: true, capture: true });
    return () => {
      for (const type of ACTIVITY_EVENTS) window.removeEventListener(type, onActivity, { capture: true });
    };
  }, [active, idleTimeoutMinutes, markActivity]);

  // Clock: warning, idle logout and absolute limit. Timestamps, not timers, so a sleeping
  // laptop or a phone in the background is handled when it wakes up.
  useEffect(() => {
    if (!active) return;
    const tick = () => {
      const now = Date.now();
      // A keep-alive route (24/7 screen) or a long task (meeting recording) counts as activity.
      if ((keepAlive || hasActivityHold()) && now - lastActivityRef.current >= 10_000) markActivity();
      const decision = guardTick({
        now,
        idleMs: now - Math.max(lastActivityRef.current, readNumber(LAST_ACTIVITY_KEY)),
        keepAlive,
        keepAliveRenewsAbsolute,
        idleTimeoutMinutes,
        idleWarningSeconds,
        sessionAbsoluteEnd: sessionAbsoluteExpiresAt,
        renewedAbsoluteEnd: readNumber(RENEWED_ABSOLUTE_KEY),
      });
      if (decision.action === 'logout') {
        logout(decision.reason);
        return;
      }
      const warning = decision.action === 'warning';
      warningRef.current = warning;
      setSecondsLeft(decision.action === 'warning' ? decision.secondsLeft : null);
    };
    tick();
    const id = window.setInterval(tick, 1_000);
    const onVisible = () => {
      if (document.visibilityState === 'visible') tick();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.clearInterval(id);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [active, keepAlive, keepAliveRenewsAbsolute, idleTimeoutMinutes, idleWarningSeconds, sessionAbsoluteExpiresAt, logout, markActivity]);

  // Another tab closed the session: this one follows.
  useEffect(() => {
    if (!active) return;
    const onStorage = (event: StorageEvent) => {
      if (event.key !== LOGOUT_KEY || !event.newValue) return;
      try {
        const { reason } = JSON.parse(event.newValue) as { reason?: SessionExpiryReason };
        logout(reason === 'absolute' ? 'absolute' : 'idle', false);
      } catch {
        logout('idle', false);
      }
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, [active, logout]);

  if (!active || secondsLeft === null) return null;

  return (
    <Modal
      opened
      onClose={() => markActivity(true)}
      withCloseButton={false}
      centered
      closeOnClickOutside={false}
      zIndex={10000}
      title={
        <Group gap='xs'>
          <IconClockPause size={18} />
          <Text fw={600}>Sesión inactiva</Text>
        </Group>
      }
    >
      <Stack gap='md'>
        <Text size='sm' aria-live='polite'>
          Por seguridad, su sesión se cerrará por inactividad en <strong>{secondsLeft}</strong>{' '}
          {secondsLeft === 1 ? 'segundo' : 'segundos'}.
        </Text>
        <Group justify='flex-end' gap='xs' wrap='wrap'>
          <Button variant='default' onClick={() => logout('idle')}>
            Cerrar sesión
          </Button>
          <Button
            data-autofocus
            onClick={() => {
              warningRef.current = false;
              setSecondsLeft(null);
              markActivity(true);
            }}
          >
            Seguir conectado
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
}
