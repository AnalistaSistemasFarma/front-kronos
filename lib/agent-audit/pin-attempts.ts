/**
 * Agent audit PIN: failed-attempt counter, lock and attempt log.
 *
 * Reuses the account lockout tables (dbo.login_failure, dbo.login_lockout) with an
 * identifier of its own, `agent-audit-pin:<user id>`, so a PIN lock never touches the
 * person's sign-in and the sign-in lock never touches the PIN. client_ip is left empty
 * on purpose: PIN failures must not count toward the per-IP sign-in limit.
 *
 * Rule: 5 failed PINs inside 15 minutes lock that user out of the module for 15 minutes.
 * Every attempt (ok, failed, refused while locked) goes to dbo.user_audit_log, never the PIN.
 *
 * Unlike the sign-in store (which fails open), these functions THROW on a database error:
 * the unlock endpoint then refuses (fail closed).
 */
import 'server-only';
import { prisma } from '../prisma';

export const PIN_MAX_FAILURES = 5;
export const PIN_FAILURE_WINDOW_MINUTES = 15;
export const PIN_LOCK_MINUTES = 15;
const PROVIDER = 'agent-audit-pin';

export const PIN_AUDIT_ACTIONS = {
  ok: 'AGENT_AUDIT_PIN_OK',
  failed: 'AGENT_AUDIT_PIN_FAILED',
  locked: 'AGENT_AUDIT_PIN_LOCKED',
  refusedWhileLocked: 'AGENT_AUDIT_PIN_REFUSED_LOCKED',
} as const;

export type PinAuditAction = (typeof PIN_AUDIT_ACTIONS)[keyof typeof PIN_AUDIT_ACTIONS];

export function pinLockIdentifier(userId: string): string {
  return `agent-audit-pin:${userId}`.slice(0, 320);
}

function minutesLeft(until: Date, now: Date): number {
  return Math.max(1, Math.ceil((until.getTime() - now.getTime()) / 60_000));
}

/** Minutes left on an active lock, or null when the user may try. Throws on DB error. */
export async function activePinLock(userId: string, now = new Date()): Promise<number | null> {
  const identifier = pinLockIdentifier(userId);
  const lock = await prisma.loginLockout.findUnique({ where: { identifier } });
  if (!lock) return null;
  if (lock.locked_until === null || lock.locked_until.getTime() > now.getTime()) {
    return lock.locked_until === null ? PIN_LOCK_MINUTES : minutesLeft(lock.locked_until, now);
  }
  await prisma.loginLockout.deleteMany({ where: { identifier, locked_until: { lte: now } } });
  return null;
}

export interface PinFailureOutcome {
  locked: boolean;
  /** Attempts left before the lock (0 when locked). */
  remaining: number;
  lockMinutes: number | null;
}

/** Records a failed PIN and locks the user at the limit. Throws on DB error. */
export async function recordPinFailure(userId: string, now = new Date()): Promise<PinFailureOutcome> {
  const identifier = pinLockIdentifier(userId);
  await prisma.loginFailure.create({ data: { identifier, client_ip: null, provider: PROVIDER, failed_at: now } });
  const since = new Date(now.getTime() - PIN_FAILURE_WINDOW_MINUTES * 60_000);
  const failures = await prisma.loginFailure.count({ where: { identifier, failed_at: { gte: since } } });
  if (failures < PIN_MAX_FAILURES) {
    return { locked: false, remaining: PIN_MAX_FAILURES - failures, lockMinutes: null };
  }
  const until = new Date(now.getTime() + PIN_LOCK_MINUTES * 60_000);
  try {
    await prisma.loginLockout.create({
      data: { identifier, id_user: userId.slice(0, 64), provider: PROVIDER, failed_attempts: failures, locked_at: now, locked_until: until },
    });
  } catch (error) {
    // A concurrent request created the lock first: it is locked either way.
    if ((error as { code?: string })?.code !== 'P2002') throw error;
  }
  await prisma.loginFailure.deleteMany({ where: { identifier } });
  return { locked: true, remaining: 0, lockMinutes: PIN_LOCK_MINUTES };
}

/** After a correct PIN the counter starts again. Throws on DB error. */
export async function clearPinFailures(userId: string): Promise<void> {
  await prisma.loginFailure.deleteMany({ where: { identifier: pinLockIdentifier(userId) } });
}

const DETAILS: Record<PinAuditAction, string> = {
  AGENT_AUDIT_PIN_OK: 'PIN de auditoría de agentes correcto: módulo desbloqueado 15 minutos',
  AGENT_AUDIT_PIN_FAILED: 'PIN de auditoría de agentes incorrecto',
  AGENT_AUDIT_PIN_LOCKED: 'PIN de auditoría de agentes bloqueado 15 minutos por intentos fallidos',
  AGENT_AUDIT_PIN_REFUSED_LOCKED: 'Intento de PIN de auditoría de agentes rechazado: bloqueo activo',
};

/** Attempt log (user, time, result, IP). Never receives the PIN. Throws on DB error. */
export async function logPinAttempt(input: {
  userId: string;
  email: string;
  action: PinAuditAction;
  clientIp: string | null;
}): Promise<void> {
  const ip = input.clientIp ? ` (IP ${input.clientIp.slice(0, 64)})` : '';
  await prisma.userAuditLog.create({
    data: { user_id: input.userId, action: input.action, performed_by: input.email.slice(0, 255), details: `${DETAILS[input.action]}${ip}` },
  });
}
