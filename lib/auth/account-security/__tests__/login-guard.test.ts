/**
 * The hooks NextAuth calls: a blocked attempt throws the encoded code (the login page shows it),
 * the lock notice goes out once, and Microsoft / passkeys are refused only when the setting says so.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_SECURITY_SETTINGS, type SecuritySettings } from '../settings';

const m = vi.hoisted(() => ({
  settings: {} as SecuritySettings,
  checkLoginAllowed: vi.fn(),
  recordLoginFailure: vi.fn(),
  clearLoginFailures: vi.fn(),
  isIdentifierLocked: vi.fn(),
  scheduleAccountLockedNotice: vi.fn(),
}));
vi.mock('../settings-store', () => ({ getSecuritySettings: async () => m.settings }));
vi.mock('../lockout-store', () => ({
  checkLoginAllowed: m.checkLoginAllowed,
  recordLoginFailure: m.recordLoginFailure,
  clearLoginFailures: m.clearLoginFailures,
  isIdentifierLocked: m.isIdentifierLocked,
}));
vi.mock('../notify', () => ({ scheduleAccountLockedNotice: m.scheduleAccountLockedNotice }));
vi.mock('../../login-audit/recorder', () => ({ currentLoginClientIp: () => '181.1.2.3' }));

import { LoginBlockedError, beginPasswordLogin, failPasswordLogin, ssoBlockedByLock, succeedPasswordLogin } from '../login-guard';
import { loginErrorMessage } from '../lockout';

describe('login guard', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    m.settings = { ...DEFAULT_SECURITY_SETTINGS };
    m.checkLoginAllowed.mockResolvedValue({ allowed: true });
  });

  it('lets the attempt through with the normalized identifier and the client IP', async () => {
    const attempt = await beginPasswordLogin('credentials', ' Ana@X.com ');
    expect(attempt).toMatchObject({ identifier: 'ana@x.com', clientIp: '181.1.2.3', provider: 'credentials' });
    expect(m.checkLoginAllowed).toHaveBeenCalledWith(expect.objectContaining({ identifier: 'ana@x.com', clientIp: '181.1.2.3' }));
  });

  it('a locked account throws ACCOUNT_LOCKED:<minutes>, readable by the login page', async () => {
    m.checkLoginAllowed.mockResolvedValue({ allowed: false, code: 'ACCOUNT_LOCKED', minutes: 9 });
    const error = await beginPasswordLogin('credentials', 'ana@x.com').catch((e) => e);
    expect(error).toBeInstanceOf(LoginBlockedError);
    expect(error.message).toBe('ACCOUNT_LOCKED:9');
    expect(loginErrorMessage(error.message)).toContain('9 minutos');
  });

  it('the failure that locks sends ONE notice with the user data; other failures send none', async () => {
    const attempt = await beginPasswordLogin('credentials', 'ana@x.com');
    m.recordLoginFailure.mockResolvedValueOnce({ locked: false, lockedUntil: null, failedAttempts: 2 });
    await failPasswordLogin(attempt, { id: 'u1', email: 'ana@x.com', name: 'Ana' });
    expect(m.scheduleAccountLockedNotice).not.toHaveBeenCalled();
    const until = new Date();
    m.recordLoginFailure.mockResolvedValueOnce({ locked: true, lockedUntil: until, failedAttempts: 5 });
    await failPasswordLogin(attempt, { id: 'u1', email: 'ana@x.com', name: 'Ana' });
    expect(m.scheduleAccountLockedNotice).toHaveBeenCalledTimes(1);
    expect(m.scheduleAccountLockedNotice.mock.calls[0]![0]).toMatchObject({ userId: 'u1', userEmail: 'ana@x.com', failedAttempts: 5, lockedUntil: until });
  });

  it('a success clears the counter of that identifier', async () => {
    const attempt = await beginPasswordLogin('supplier-nit', '900123');
    await succeedPasswordLogin(attempt);
    expect(m.clearLoginFailures).toHaveBeenCalledWith('nit:900123');
  });

  it('Microsoft and passkeys are not stopped by the lock unless lockoutBlocksSso is on', async () => {
    m.isIdentifierLocked.mockResolvedValue({ locked: true, minutes: 7 });
    expect(await ssoBlockedByLock('ana@x.com')).toBeNull();
    expect(m.isIdentifierLocked).not.toHaveBeenCalled();
    m.settings = { ...DEFAULT_SECURITY_SETTINGS, lockoutBlocksSso: true };
    const blocked = await ssoBlockedByLock('ana@x.com');
    expect(blocked?.message).toBe('ACCOUNT_LOCKED:7');
    m.isIdentifierLocked.mockResolvedValue({ locked: false, minutes: null });
    expect(await ssoBlockedByLock('ana@x.com')).toBeNull();
  });
});
