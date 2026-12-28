/**
 * ACCOUNT LOCKOUT — pure rules (no database).
 *
 * Same idea as the SGC signature lock (lib/sgc/signature/reauth.ts: 5 failures in 15 minutes,
 * counted from a log inside a sliding window), now parametrizable and applied to the
 * credentials login. The store (lockout-store.ts) reads and writes the tables; everything
 * that decides lives here so it can be tested without a database.
 *
 * No account enumeration: failures are counted per IDENTIFIER (what the person typed), so an
 * email that does not exist gets locked exactly like one that exists, with the same message.
 */
import type { SecuritySettings } from './settings';
import { brandText } from '../../brand/config';

/** Login providers that use a password and therefore count failures and honor the lock. */
export type PasswordProvider = 'credentials' | 'supplier-nit';

/** Error codes thrown by `authorize` (NextAuth sends them back to the login page as `error`). */
export const LOGIN_ERROR_CODES = {
  accountLocked: 'ACCOUNT_LOCKED',
  ipRateLimited: 'IP_RATE_LIMITED',
} as const;

export type LoginErrorCode = (typeof LOGIN_ERROR_CODES)[keyof typeof LOGIN_ERROR_CODES];

/** Lower-case trimmed email, or `nit:<nit>` for the supplier login. Null when empty. */
export function lockIdentifier(provider: PasswordProvider, raw: string | null | undefined): string | null {
  const value = String(raw ?? '').trim().toLowerCase();
  if (!value) return null;
  const id = provider === 'supplier-nit' ? `nit:${value}` : value;
  return id.slice(0, 320);
}

export interface LockRow {
  lockedAt: Date;
  /** Null = until an administrator unlocks. */
  lockedUntil: Date | null;
}

export function isLockActive(lock: LockRow | null | undefined, now: Date): boolean {
  if (!lock) return false;
  return lock.lockedUntil === null || lock.lockedUntil.getTime() > now.getTime();
}

/** Whole minutes left (at least 1), or null when the lock has no end. */
export function remainingMinutes(until: Date | null, now: Date): number | null {
  if (until === null) return null;
  return Math.max(1, Math.ceil((until.getTime() - now.getTime()) / 60_000));
}

export function windowStart(settings: Pick<SecuritySettings, 'failureWindowMinutes'>, now: Date): Date {
  return new Date(now.getTime() - settings.failureWindowMinutes * 60_000);
}

export function lockoutEnabled(settings: Pick<SecuritySettings, 'maxFailedAttempts'>): boolean {
  return settings.maxFailedAttempts > 0;
}

/** True when the failures inside the window reach the limit. */
export function shouldLock(failuresInWindow: number, settings: Pick<SecuritySettings, 'maxFailedAttempts'>): boolean {
  return lockoutEnabled(settings) && failuresInWindow >= settings.maxFailedAttempts;
}

/** End of a new lock; null = until an administrator unlocks (lockoutMinutes = 0). */
export function lockUntil(settings: Pick<SecuritySettings, 'lockoutMinutes'>, now: Date): Date | null {
  if (settings.lockoutMinutes <= 0) return null;
  return new Date(now.getTime() + settings.lockoutMinutes * 60_000);
}

/**
 * Per-IP rate limit. `oldestFailureAt` is the oldest failure from that IP inside the window:
 * when it leaves the window the count drops below the limit again.
 */
export function ipLimitDecision(
  ipFailuresInWindow: number,
  oldestFailureAt: Date | null,
  settings: Pick<SecuritySettings, 'ipMaxFailedAttempts' | 'failureWindowMinutes'>,
  now: Date
): { limited: false } | { limited: true; minutes: number } {
  if (settings.ipMaxFailedAttempts <= 0 || ipFailuresInWindow < settings.ipMaxFailedAttempts) return { limited: false };
  const frees = oldestFailureAt
    ? new Date(oldestFailureAt.getTime() + settings.failureWindowMinutes * 60_000)
    : new Date(now.getTime() + settings.failureWindowMinutes * 60_000);
  return { limited: true, minutes: remainingMinutes(frees, now) ?? 1 };
}

/** `ACCOUNT_LOCKED:12` (minutes left) or `ACCOUNT_LOCKED:admin` (until an administrator unlocks). */
export function encodeLoginError(code: LoginErrorCode, minutes: number | null): string {
  return `${code}:${minutes === null ? 'admin' : Math.max(1, Math.round(minutes))}`;
}

export function decodeLoginError(
  value: string | null | undefined
): { code: LoginErrorCode; minutes: number | null } | null {
  if (!value) return null;
  const match = /^(ACCOUNT_LOCKED|IP_RATE_LIMITED):(admin|\d{1,6})$/.exec(value.trim());
  if (!match) return null;
  return { code: match[1] as LoginErrorCode, minutes: match[2] === 'admin' ? null : Number(match[2]) };
}

function minutesText(minutes: number): string {
  return minutes === 1 ? '1 minuto' : `${minutes} minutos`;
}

/**
 * Spanish message for the login page. It never says whether the account exists: unknown
 * identifiers are locked the same way. Null when the error is not one of ours.
 */
export function loginErrorMessage(value: string | null | undefined): string | null {
  const decoded = decodeLoginError(value);
  if (!decoded) return null;
  if (decoded.code === LOGIN_ERROR_CODES.ipRateLimited) {
    return `Demasiados intentos fallidos desde esta conexión. Por seguridad, intente de nuevo en ${minutesText(decoded.minutes ?? 1)}.`;
  }
  if (decoded.minutes === null) {
    return brandText('Por seguridad, el ingreso con contraseña de esta cuenta quedó bloqueado por varios intentos fallidos. Comuníquese con un administrador de SynerLink para desbloquearlo.');
  }
  return `Por seguridad, el ingreso con contraseña de esta cuenta quedó bloqueado por varios intentos fallidos. Intente de nuevo en ${minutesText(decoded.minutes)}.`;
}
