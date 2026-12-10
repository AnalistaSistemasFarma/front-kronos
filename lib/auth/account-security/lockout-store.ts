/**
 * ACCOUNT LOCKOUT — database access (dbo.login_failure and dbo.login_lockout).
 *
 * Flow for every password login (credentials and supplier NIT), from `authorize`:
 *   1. checkLoginAllowed  BEFORE checking the password: an active lock or an IP over its limit
 *                         refuses the attempt without even comparing the password.
 *   2. recordLoginFailure on every failed attempt (also unknown emails: no enumeration). When
 *                         the identifier reaches the limit inside the window, it is locked and
 *                         its counted failures are cleared (a fresh count after the lock ends).
 *   3. clearLoginFailures after a successful login (resets the counter).
 *
 * Golden rule shared with the login audit: a database problem NEVER breaks the login. Each
 * function catches, logs at most once per minute and lets the login continue (fail open).
 */
import 'server-only';
import { prisma } from '../../prisma';
import {
  LOGIN_ERROR_CODES,
  ipLimitDecision,
  isLockActive,
  lockUntil,
  lockoutEnabled,
  remainingMinutes,
  shouldLock,
  windowStart,
  type LoginErrorCode,
  type PasswordProvider,
} from './lockout';
import type { SecuritySettings } from './settings';

let lastErrorLogAt = 0;
function logError(context: string, error: unknown) {
  const now = Date.now();
  if (now - lastErrorLogAt < 60_000) return;
  lastErrorLogAt = now;
  console.error(`[account-security] ${context} (the login continued):`, error instanceof Error ? error.message : error);
}

export type LoginGate = { allowed: true } | { allowed: false; code: LoginErrorCode; minutes: number | null };

/** Is a password attempt for this identifier (and from this IP) allowed right now? Never throws. */
export async function checkLoginAllowed(input: {
  identifier: string | null;
  clientIp: string | null;
  settings: SecuritySettings;
  now?: Date;
}): Promise<LoginGate> {
  const now = input.now ?? new Date();
  const { settings } = input;
  try {
    if (input.identifier && lockoutEnabled(settings)) {
      const lock = await prisma.loginLockout.findUnique({ where: { identifier: input.identifier } });
      if (lock) {
        const row = { lockedAt: lock.locked_at, lockedUntil: lock.locked_until };
        if (isLockActive(row, now)) {
          return { allowed: false, code: LOGIN_ERROR_CODES.accountLocked, minutes: remainingMinutes(row.lockedUntil, now) };
        }
        // Expired lock: removed lazily.
        await prisma.loginLockout.deleteMany({ where: { identifier: input.identifier, locked_until: { lte: now } } });
      }
    }
    if (input.clientIp && settings.ipMaxFailedAttempts > 0) {
      const since = windowStart(settings, now);
      const [count, oldest] = await Promise.all([
        prisma.loginFailure.count({ where: { client_ip: input.clientIp, failed_at: { gte: since } } }),
        prisma.loginFailure.findFirst({
          where: { client_ip: input.clientIp, failed_at: { gte: since } },
          orderBy: { failed_at: 'asc' },
          select: { failed_at: true },
        }),
      ]);
      const decision = ipLimitDecision(count, oldest?.failed_at ?? null, settings, now);
      if (decision.limited) return { allowed: false, code: LOGIN_ERROR_CODES.ipRateLimited, minutes: decision.minutes };
    }
  } catch (error) {
    logError('Could not check the login lock', error);
  }
  return { allowed: true };
}

export interface FailureOutcome {
  /** True only for the attempt that created the lock (notifications go out once). */
  locked: boolean;
  lockedUntil: Date | null;
  failedAttempts: number;
}

const PURGE_EVERY_N_FAILURES = 50;
const PURGE_OLDER_THAN_MS = 2 * 24 * 60 * 60 * 1000;
let failuresSincePurge = 0;

/** Records a failed password attempt and locks the identifier when it reaches the limit. Never throws. */
export async function recordLoginFailure(input: {
  identifier: string | null;
  userId: string | null;
  clientIp: string | null;
  provider: PasswordProvider;
  settings: SecuritySettings;
  now?: Date;
}): Promise<FailureOutcome> {
  const now = input.now ?? new Date();
  const none: FailureOutcome = { locked: false, lockedUntil: null, failedAttempts: 0 };
  const { settings } = input;
  // Without an identifier (empty form) only the IP is counted.
  const identifier = input.identifier ?? '';
  try {
    await prisma.loginFailure.create({
      data: {
        identifier: identifier.slice(0, 320),
        client_ip: input.clientIp ? input.clientIp.slice(0, 64) : null,
        provider: input.provider,
        failed_at: now,
      },
    });
    void purgeOldFailures(now);
    if (!identifier || !lockoutEnabled(settings)) return none;

    const failures = await prisma.loginFailure.count({
      where: { identifier, failed_at: { gte: windowStart(settings, now) } },
    });
    if (!shouldLock(failures, settings)) return { ...none, failedAttempts: failures };

    const until = lockUntil(settings, now);
    try {
      await prisma.loginLockout.create({
        data: {
          identifier,
          id_user: input.userId ? input.userId.slice(0, 64) : null,
          provider: input.provider,
          failed_attempts: failures,
          locked_at: now,
          locked_until: until,
        },
      });
    } catch (error) {
      // Another request created the lock first (primary key): it already counts, no second notice.
      if ((error as { code?: string })?.code === 'P2002') return { locked: false, lockedUntil: until, failedAttempts: failures };
      throw error;
    }
    // Fresh count once the lock ends.
    await prisma.loginFailure.deleteMany({ where: { identifier } });
    return { locked: true, lockedUntil: until, failedAttempts: failures };
  } catch (error) {
    logError('Could not record the failed login', error);
    return none;
  }
}

async function purgeOldFailures(now: Date): Promise<void> {
  failuresSincePurge += 1;
  if (failuresSincePurge < PURGE_EVERY_N_FAILURES) return;
  failuresSincePurge = 0;
  try {
    await prisma.$executeRaw`
      DELETE TOP (5000) FROM [dbo].[login_failure] WHERE failed_at < ${new Date(now.getTime() - PURGE_OLDER_THAN_MS)}
    `;
  } catch (error) {
    logError('Could not purge old failed logins', error);
  }
}

/** After a successful password login: the counter starts again. Never throws. */
export async function clearLoginFailures(identifier: string | null): Promise<void> {
  if (!identifier) return;
  try {
    await prisma.loginFailure.deleteMany({ where: { identifier } });
  } catch (error) {
    logError('Could not clear the failed logins', error);
  }
}

export interface LockStatus {
  identifier: string;
  lockedAt: string;
  lockedUntil: string | null;
  failedAttempts: number;
}

/** Active locks for these identifiers (Users screen). Throws: the caller decides. */
export async function getActiveLocks(identifiers: string[], now = new Date()): Promise<Map<string, LockStatus>> {
  const ids = [...new Set(identifiers.map((i) => i.trim().toLowerCase()).filter(Boolean))];
  const out = new Map<string, LockStatus>();
  if (!ids.length) return out;
  const rows = await prisma.loginLockout.findMany({ where: { identifier: { in: ids } } });
  for (const r of rows) {
    if (!isLockActive({ lockedAt: r.locked_at, lockedUntil: r.locked_until }, now)) continue;
    out.set(r.identifier, {
      identifier: r.identifier,
      lockedAt: r.locked_at.toISOString(),
      lockedUntil: r.locked_until ? r.locked_until.toISOString() : null,
      failedAttempts: r.failed_attempts,
    });
  }
  return out;
}

/** Is this email locked right now? Used for Microsoft and passkeys when lockoutBlocksSso is on. Never throws. */
export async function isIdentifierLocked(identifier: string | null, now = new Date()): Promise<{ locked: boolean; minutes: number | null }> {
  if (!identifier) return { locked: false, minutes: null };
  try {
    const lock = await prisma.loginLockout.findUnique({ where: { identifier } });
    if (!lock) return { locked: false, minutes: null };
    const row = { lockedAt: lock.locked_at, lockedUntil: lock.locked_until };
    return isLockActive(row, now) ? { locked: true, minutes: remainingMinutes(row.lockedUntil, now) } : { locked: false, minutes: null };
  } catch (error) {
    logError('Could not read the login lock', error);
    return { locked: false, minutes: null };
  }
}

/**
 * Administrator unlock: removes the lock and the counted failures, and leaves a row in
 * user_audit_log (when the identifier belongs to a user). Returns whether a lock existed.
 */
export async function unlockIdentifier(input: { identifier: string; userId: string | null; actorEmail: string }): Promise<boolean> {
  const identifier = input.identifier.trim().toLowerCase();
  return prisma.$transaction(async (tx) => {
    const removed = await tx.loginLockout.deleteMany({ where: { identifier } });
    await tx.loginFailure.deleteMany({ where: { identifier } });
    if (input.userId) {
      await tx.userAuditLog.create({
        data: {
          user_id: input.userId,
          action: 'ACCOUNT_UNLOCK',
          performed_by: input.actorEmail,
          details: removed.count > 0 ? 'Cuenta desbloqueada por un administrador' : 'Desbloqueo solicitado; la cuenta no tenía bloqueo activo',
        },
      });
    }
    return removed.count > 0;
  });
}
