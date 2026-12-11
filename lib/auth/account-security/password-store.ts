/**
 * PASSWORD POLICY — database side. Every path that sets a password goes through here:
 * self change (also the forced change), admin create and admin reset. It validates the policy
 * of the security settings, blocks reuse of the last N passwords (bcrypt hashes only, in
 * dbo.user_password_history), stores the new hash and updates dbo.user_credential_state
 * (change date for the expiry, forced change flag).
 */
import 'server-only';
import bcrypt from 'bcryptjs';
import type { Prisma } from '../../../app/generated/prisma';
import { prisma } from '../../prisma';
import {
  forcedChangeAfter,
  passwordChangeRequirement,
  passwordPolicyFromSettings,
  validatePassword,
  type CredentialState,
  type PasswordChangeReason,
} from './password-policy';
import type { SecuritySettings } from './settings';
import { getSecuritySettings } from './settings-store';

export const PASSWORD_BCRYPT_COST = 12;
/** History rows kept per user (the setting can ask for up to 24). */
const HISTORY_KEEP = 24;

export class PasswordPolicyError extends Error {
  constructor(public readonly errors: string[]) {
    super(errors.join(' '));
    this.name = 'PasswordPolicyError';
  }
}

export type PasswordAction = 'admin_create' | 'admin_reset' | 'self_change';

/** Policy check without history (for a user that does not exist yet). Throws PasswordPolicyError. */
export function assertPasswordPolicy(password: unknown, settings: SecuritySettings): asserts password is string {
  const errors = validatePassword(password, passwordPolicyFromSettings(settings));
  if (errors.length) throw new PasswordPolicyError(errors);
}

/** Is the password equal to the current one or to any of the last N? (N from the settings) */
export async function isPasswordReused(
  userId: string,
  password: string,
  historyCount: number,
  db: Pick<typeof prisma, 'user' | 'userPasswordHistory'> = prisma
): Promise<boolean> {
  if (historyCount <= 0) return false;
  const [user, history] = await Promise.all([
    db.user.findUnique({ where: { id: userId }, select: { password: true } }),
    db.userPasswordHistory.findMany({
      where: { id_user: userId },
      orderBy: [{ created_at: 'desc' }, { id: 'desc' }],
      take: historyCount,
      select: { password_hash: true },
    }),
  ]);
  const hashes = new Set<string>(history.map((h) => h.password_hash));
  if (user?.password) hashes.add(user.password);
  for (const hash of hashes) {
    if (await bcrypt.compare(password, hash).catch(() => false)) return true;
  }
  return false;
}

/**
 * Inside a transaction, after the user row has the new hash: history row, trim of old history,
 * and the credential state (change date + forced change flag).
 */
export async function recordPasswordSet(
  tx: Prisma.TransactionClient,
  input: { userId: string; hash: string; actorEmail: string; forcedReason: 'first_login' | 'admin_reset' | null; now?: Date }
): Promise<void> {
  const now = input.now ?? new Date();
  const userId = input.userId.slice(0, 64);
  await tx.userPasswordHistory.create({
    data: { id_user: userId, password_hash: input.hash, created_at: now, created_by: input.actorEmail.slice(0, 320) },
  });
  const old = await tx.userPasswordHistory.findMany({
    where: { id_user: userId },
    orderBy: [{ created_at: 'desc' }, { id: 'desc' }],
    skip: HISTORY_KEEP,
    select: { id: true },
  });
  if (old.length) await tx.userPasswordHistory.deleteMany({ where: { id: { in: old.map((o) => o.id) } } });
  const state = {
    password_changed_at: now,
    must_change_password: input.forcedReason !== null,
    must_change_reason: input.forcedReason,
    updated_at: now,
  };
  await tx.userCredentialState.upsert({ where: { id_user: userId }, create: { id_user: userId, ...state }, update: state });
}

/**
 * Sets the password of an EXISTING user (admin reset or self change): policy, history, hash,
 * state. The caller writes its own user_audit_log row. Throws PasswordPolicyError.
 */
export async function changeUserPassword(input: {
  userId: string;
  newPassword: unknown;
  actorEmail: string;
  action: Exclude<PasswordAction, 'admin_create'>;
  settings?: SecuritySettings;
}): Promise<void> {
  const settings = input.settings ?? (await getSecuritySettings({ fresh: true }));
  assertPasswordPolicy(input.newPassword, settings);
  const password = input.newPassword;
  if (await isPasswordReused(input.userId, password, settings.passwordHistoryCount)) {
    throw new PasswordPolicyError([
      settings.passwordHistoryCount === 1
        ? 'La nueva contraseña no puede ser igual a la actual.'
        : `La nueva contraseña no puede ser igual a ninguna de las últimas ${settings.passwordHistoryCount}.`,
    ]);
  }
  const hash = await bcrypt.hash(password, PASSWORD_BCRYPT_COST);
  const forcedReason = forcedChangeAfter(input.action, settings);
  await prisma.$transaction(async (tx) => {
    await tx.user.update({ where: { id: input.userId }, data: { password: hash } });
    await recordPasswordSet(tx, { userId: input.userId, hash, actorEmail: input.actorEmail, forcedReason });
  });
}

export async function readCredentialState(userId: string): Promise<CredentialState | null> {
  const row = await prisma.userCredentialState.findUnique({ where: { id_user: userId.slice(0, 64) } });
  if (!row) return null;
  return { passwordChangedAt: row.password_changed_at, mustChangePassword: row.must_change_password, mustChangeReason: row.must_change_reason };
}

let lastErrorLogAt = 0;

/**
 * At a password login: is a change required? Also starts the expiry clock for users whose
 * password predates this feature (no state row: the clock starts at this login, so nobody
 * is forced to change on the day it is deployed). Never throws (fail open).
 */
export async function passwordChangeRequiredAtLogin(userId: string, settings: SecuritySettings, now = new Date()): Promise<PasswordChangeReason | null> {
  try {
    const state = await readCredentialState(userId);
    if (!state) {
      await prisma.userCredentialState
        .create({ data: { id_user: userId.slice(0, 64), password_changed_at: now, must_change_password: false, updated_at: now } })
        .catch(() => undefined);
      return null;
    }
    if (!state.passwordChangedAt && !state.mustChangePassword) {
      await prisma.userCredentialState
        .update({ where: { id_user: userId.slice(0, 64) }, data: { password_changed_at: now, updated_at: now } })
        .catch(() => undefined);
      return null;
    }
    return passwordChangeRequirement(state, settings, now);
  } catch (error) {
    const t = Date.now();
    if (t - lastErrorLogAt > 60_000) {
      lastErrorLogAt = t;
      console.error('[account-security] Could not read the credential state (the login continued):', error instanceof Error ? error.message : error);
    }
    return null;
  }
}
