import { describe, expect, it } from 'vitest';
import { IDLE_SERVER_GRACE_MS } from '../session-policy';
import { accountSecurityGate } from '../middleware-gate';

const NOW = Date.parse('2026-12-10T20:00:00Z');
const fresh = { authAt: NOW - 60_000, lastActivityAt: NOW - 60_000, idleTimeoutMinutes: 30, absoluteSessionHours: 12 };
const idle = { ...fresh, lastActivityAt: NOW - 30 * 60_000 - IDLE_SERVER_GRACE_MS - 1_000 };

describe('middleware account security gate', () => {
  it('no session, or a Bearer API key: never touched (agents, MCP, integrations)', () => {
    expect(accountSecurityGate({ token: null, pathname: '/home', authorization: null, now: NOW })).toEqual({ action: 'next' });
    expect(
      accountSecurityGate({ token: { ...idle, passwordChangeReason: 'expired' }, pathname: '/api/requests-general/view-requests', authorization: 'Bearer abc', now: NOW })
    ).toEqual({ action: 'next' });
  });

  it('idle session: pages go to the login with the reason; APIs are left to getServerSession', () => {
    expect(accountSecurityGate({ token: idle, pathname: '/process/x', authorization: null, now: NOW })).toEqual({ action: 'login', reason: 'idle' });
    expect(accountSecurityGate({ token: idle, pathname: '/api/passkeys/login/options', authorization: null, now: NOW })).toEqual({ action: 'next' });
    expect(accountSecurityGate({ token: fresh, pathname: '/home', authorization: null, now: NOW })).toEqual({ action: 'next' });
  });

  it('absolute limit on pages', () => {
    const old = { ...fresh, authAt: NOW - 13 * 3_600_000 };
    expect(accountSecurityGate({ token: old, pathname: '/dashboard', authorization: null, now: NOW })).toEqual({ action: 'login', reason: 'absolute' });
  });

  it('forced password change: pages to /change-password, APIs 403, except the allowed ones', () => {
    const t = { ...fresh, passwordChangeReason: 'first_login' };
    expect(accountSecurityGate({ token: t, pathname: '/home', authorization: null, now: NOW })).toEqual({ action: 'change-password-page' });
    expect(accountSecurityGate({ token: t, pathname: '/api/users', authorization: null, now: NOW })).toEqual({ action: 'change-password-api' });
    expect(accountSecurityGate({ token: t, pathname: '/api/profile/change-password', authorization: null, now: NOW })).toEqual({ action: 'next' });
    expect(accountSecurityGate({ token: t, pathname: '/api/auth/session', authorization: null, now: NOW })).toEqual({ action: 'next' });
  });

  it('legacy tokens (no times, no limits copied yet) pass', () => {
    expect(accountSecurityGate({ token: { role: 'user' } as never, pathname: '/home', authorization: null, now: NOW })).toEqual({ action: 'next' });
  });
});
