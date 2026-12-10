import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

/**
 * Account security (2026-12-10) against a real SQL Server (CI: `prisma db push`): settings with
 * audit (who, when, old -> new), lockout after N failures inside the window, per-IP limit, admin
 * unlock with its user_audit_log row, and the password history / forced change state.
 */
const url = process.env.SGC_IT_DATABASE_URL;

vi.mock('../../../lib/prisma', async () => {
  const { PrismaClient } = await import('../../../app/generated/prisma');
  return { prisma: new PrismaClient({ datasources: { db: { url: process.env.SGC_IT_DATABASE_URL ?? 'sqlserver://localhost:1;database=x;user=x;password=x' } } }) };
});

import { prisma } from '../../../lib/prisma';
import { DEFAULT_SECURITY_SETTINGS, SecuritySettingsValidationError } from '../../../lib/auth/account-security/settings';
import { getSecuritySettings, listSecuritySettingsAudit, updateSecuritySettings } from '../../../lib/auth/account-security/settings-store';
import {
  PasswordPolicyError,
  changeUserPassword,
  passwordChangeRequiredAtLogin,
  readCredentialState,
} from '../../../lib/auth/account-security/password-store';
import {
  checkLoginAllowed,
  clearLoginFailures,
  getActiveLocks,
  recordLoginFailure,
  unlockIdentifier,
} from '../../../lib/auth/account-security/lockout-store';

describe.skipIf(!url)('Account security · integration with SQL Server', () => {
  const s = Date.now().toString(36);
  const email = `lockout.${s}@gsslatam.com`;
  let userId = '';

  beforeAll(async () => {
    await prisma.securitySetting.deleteMany({});
    const user = await prisma.user.create({ data: { email, name: 'Lockout IT', isActive: true } });
    userId = user.id;
  });

  afterAll(async () => {
    await prisma.securitySetting.deleteMany({});
    await prisma.loginFailure.deleteMany({ where: { identifier: { contains: s } } });
    await prisma.loginLockout.deleteMany({ where: { identifier: { contains: s } } });
    await prisma.$disconnect();
  });

  it('without a settings row the defaults apply', async () => {
    expect(await getSecuritySettings({ fresh: true })).toEqual(DEFAULT_SECURITY_SETTINGS);
  });

  it('saves a change and writes one audit row per changed setting (old -> new, who, IP)', async () => {
    const actor = `admin.${s}@gsslatam.com`;
    const result = await updateSecuritySettings({ maxFailedAttempts: 3, lockoutMinutes: 0, idleTimeoutMinutes: 30 }, actor, '10.1.2.3');
    expect(result.changes.map((c) => c.column).sort()).toEqual(['lockout_minutes', 'max_failed_attempts']);
    const row = await prisma.securitySetting.findUnique({ where: { id: 1 } });
    expect(row).toMatchObject({ max_failed_attempts: 3, lockout_minutes: 0, updated_by: actor });
    const audit = (await listSecuritySettingsAudit(10)).filter((a) => a.changedBy === actor);
    expect(audit).toHaveLength(2);
    expect(audit.find((a) => a.settingKey === 'max_failed_attempts')).toMatchObject({ oldValue: '5', newValue: '3', clientIp: '10.1.2.3' });
    expect((await getSecuritySettings({ fresh: true })).maxFailedAttempts).toBe(3);

    // Same values again: nothing to audit.
    const again = await updateSecuritySettings({ maxFailedAttempts: 3 }, actor, null);
    expect(again.changes).toHaveLength(0);
    expect((await listSecuritySettingsAudit(50)).filter((a) => a.changedBy === actor)).toHaveLength(2);
  });

  it('an invalid combination is rejected and nothing is written', async () => {
    const actor = `bad.${s}@gsslatam.com`;
    await expect(updateSecuritySettings({ idleTimeoutMinutes: 1, idleWarningSeconds: 120 }, actor, null)).rejects.toBeInstanceOf(
      SecuritySettingsValidationError
    );
    expect((await listSecuritySettingsAudit(50)).filter((a) => a.changedBy === actor)).toHaveLength(0);
  });

  it('locks after N failures inside the window (lockoutMinutes 0 = until unlock), refuses, and an admin unlocks it', async () => {
    const settings = await getSecuritySettings({ fresh: true });
    const now = new Date();
    const fail = () => recordLoginFailure({ identifier: email, userId, clientIp: `10.9.${s.length}.1`, provider: 'credentials', settings, now });
    expect((await fail()).locked).toBe(false);
    expect((await fail()).locked).toBe(false);
    const third = await fail();
    expect(third).toMatchObject({ locked: true, lockedUntil: null, failedAttempts: 3 });

    const gate = await checkLoginAllowed({ identifier: email, clientIp: null, settings });
    expect(gate).toEqual({ allowed: false, code: 'ACCOUNT_LOCKED', minutes: null });
    expect((await getActiveLocks([email])).has(email)).toBe(true);

    expect(await unlockIdentifier({ identifier: email, userId, actorEmail: `admin.${s}@gsslatam.com` })).toBe(true);
    expect(await checkLoginAllowed({ identifier: email, clientIp: null, settings })).toEqual({ allowed: true });
    const log = await prisma.userAuditLog.findFirst({ where: { user_id: userId, action: 'ACCOUNT_UNLOCK' } });
    expect(log?.performed_by).toBe(`admin.${s}@gsslatam.com`);
  });

  it('failures older than the window do not count, and a success resets the counter', async () => {
    const settings = { ...(await getSecuritySettings({ fresh: true })), maxFailedAttempts: 3, failureWindowMinutes: 15 };
    const id = `window.${s}@gsslatam.com`;
    const old = new Date(Date.now() - 30 * 60_000);
    await recordLoginFailure({ identifier: id, userId: null, clientIp: null, provider: 'credentials', settings, now: old });
    await recordLoginFailure({ identifier: id, userId: null, clientIp: null, provider: 'credentials', settings, now: old });
    const recent = await recordLoginFailure({ identifier: id, userId: null, clientIp: null, provider: 'credentials', settings });
    expect(recent).toMatchObject({ locked: false, failedAttempts: 1 });
    await clearLoginFailures(id);
    expect(await prisma.loginFailure.count({ where: { identifier: id } })).toBe(0);
  });

  it('per-IP limit across different accounts', async () => {
    const settings = { ...(await getSecuritySettings({ fresh: true })), maxFailedAttempts: 0, ipMaxFailedAttempts: 3 };
    const ip = `172.16.${s.length}.99`;
    for (let i = 0; i < 3; i++) {
      await recordLoginFailure({ identifier: `ip${i}.${s}@x.com`, userId: null, clientIp: ip, provider: 'credentials', settings });
    }
    const gate = await checkLoginAllowed({ identifier: `fresh.${s}@x.com`, clientIp: ip, settings });
    expect(gate).toMatchObject({ allowed: false, code: 'IP_RATE_LIMITED' });
    await prisma.loginFailure.deleteMany({ where: { client_ip: ip } });
  });

  it('password history and forced change: admin reset forces, self change clears, reuse is refused', async () => {
    const settings = { ...(await getSecuritySettings({ fresh: true })), passwordHistoryCount: 2 };
    await changeUserPassword({ userId, newPassword: 'Primera#2026', actorEmail: 'admin@x.com', action: 'admin_reset', settings });
    expect(await readCredentialState(userId)).toMatchObject({ mustChangePassword: true, mustChangeReason: 'admin_reset' });
    expect(await passwordChangeRequiredAtLogin(userId, settings)).toBe('admin_reset');

    await changeUserPassword({ userId, newPassword: 'Segunda#2026', actorEmail: email, action: 'self_change', settings });
    expect(await readCredentialState(userId)).toMatchObject({ mustChangePassword: false, mustChangeReason: null });
    await expect(
      changeUserPassword({ userId, newPassword: 'Primera#2026', actorEmail: email, action: 'self_change', settings })
    ).rejects.toBeInstanceOf(PasswordPolicyError);

    const history = await prisma.userPasswordHistory.findMany({ where: { id_user: userId } });
    expect(history).toHaveLength(2);
    for (const h of history) expect(h.password_hash).toMatch(/^\$2[aby]\$12\$/);
  }, 60_000);
});
