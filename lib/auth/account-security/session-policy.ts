/**
 * SESSION LIMITS — pure rules (no database), shared by the NextAuth jwt callback (server), the
 * middleware (edge) and the idle guard (browser).
 *
 *   - Idle timeout: the browser sends an activity heartbeat (at most once a minute, shared by
 *     all tabs) only on real activity (keyboard, mouse, touch). Background polling does NOT
 *     count. The server expires the session when the last heartbeat is older than the idle
 *     time plus a small grace for the heartbeat throttle.
 *   - Absolute limit: hours since the sign-in, regardless of activity.
 *
 * Token fields (JWT): authAt and lastActivityAt in epoch ms, plus a copy of the limits so the
 * middleware (which cannot read the database) can enforce them too.
 */

export type SessionExpiryReason = 'idle' | 'absolute';

export interface SessionLimits {
  idleTimeoutMinutes: number;
  absoluteSessionHours: number;
}

export interface SessionTimes {
  authAt?: number | null;
  lastActivityAt?: number | null;
  /** Last silent renewal from a keep-alive route (keep-alive-routes.ts); the absolute limit counts from here. */
  renewedAt?: number | null;
}

/** Margin for the heartbeat throttle (the browser logs out exactly at the idle time). */
export const IDLE_SERVER_GRACE_MS = 2 * 60_000;
/** The browser sends at most one activity heartbeat per this interval (all tabs together). */
export const ACTIVITY_HEARTBEAT_MS = 60_000;

function validTime(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0;
}

/** Start of the absolute limit: the sign-in, or the last keep-alive renewal when it is later. */
export function absoluteStart(authAt: unknown, renewedAt?: unknown): number | null {
  if (!validTime(authAt)) return null;
  return validTime(renewedAt) && renewedAt > authAt ? renewedAt : authAt;
}

/** Why the session is over, or null while it is valid. Missing times never expire (legacy tokens). */
export function sessionExpiry(times: SessionTimes, limits: SessionLimits, now: number): SessionExpiryReason | null {
  const start = absoluteStart(times.authAt, times.renewedAt);
  if (limits.absoluteSessionHours > 0 && start !== null && now - start > limits.absoluteSessionHours * 3_600_000) {
    return 'absolute';
  }
  if (
    limits.idleTimeoutMinutes > 0 &&
    validTime(times.lastActivityAt) &&
    now - times.lastActivityAt > limits.idleTimeoutMinutes * 60_000 + IDLE_SERVER_GRACE_MS
  ) {
    return 'idle';
  }
  return null;
}

/** Absolute end of the session in epoch ms, or null without an absolute limit. */
export function absoluteExpiresAt(
  authAt: number | null | undefined,
  limits: SessionLimits,
  renewedAt?: number | null
): number | null {
  const start = absoluteStart(authAt, renewedAt);
  if (limits.absoluteSessionHours <= 0 || start === null) return null;
  return start + limits.absoluteSessionHours * 3_600_000;
}

/** Browser side: what to do after `idleMs` without activity. */
export function idleStage(
  idleMs: number,
  limits: { idleTimeoutMinutes: number; idleWarningSeconds: number }
): { stage: 'active' } | { stage: 'warning'; secondsLeft: number } | { stage: 'expired' } {
  if (limits.idleTimeoutMinutes <= 0) return { stage: 'active' };
  const timeoutMs = limits.idleTimeoutMinutes * 60_000;
  if (idleMs >= timeoutMs) return { stage: 'expired' };
  const warningMs = Math.min(limits.idleWarningSeconds * 1000, timeoutMs);
  if (idleMs >= timeoutMs - warningMs) return { stage: 'warning', secondsLeft: Math.max(1, Math.ceil((timeoutMs - idleMs) / 1000)) };
  return { stage: 'active' };
}

/** Query value used on /login after an automatic logout. */
export const LOGOUT_REASON_PARAM = 'reason';

export function logoutReasonMessage(reason: string | null | undefined): string | null {
  if (reason === 'idle') return 'Su sesión se cerró por inactividad. Inicie sesión de nuevo para continuar.';
  if (reason === 'absolute') return 'Su sesión alcanzó la duración máxima permitida. Inicie sesión de nuevo para continuar.';
  return null;
}

/** Error thrown by the jwt callback to end an expired session (NextAuth then clears the cookie). */
export class SessionExpiredError extends Error {
  constructor(public readonly reason: SessionExpiryReason) {
    super(`SESSION_EXPIRED:${reason}`);
    this.name = 'SessionExpiredError';
  }
}

export function isSessionExpiredError(value: unknown): boolean {
  if (value instanceof SessionExpiredError) return true;
  const message = (value as { message?: unknown } | null)?.message;
  return typeof message === 'string' && message.startsWith('SESSION_EXPIRED:');
}
