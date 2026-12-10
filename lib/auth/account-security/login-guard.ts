/**
 * ACCOUNT LOCKOUT — the three hooks that NextAuth's password `authorize` functions call.
 *
 *   const attempt = await beginPasswordLogin('credentials', email);   // throws when blocked
 *   ...wrong password / unknown user / inactive...
 *   await failPasswordLogin(attempt, user);                           // counts, maybe locks
 *   ...success...
 *   await succeedPasswordLogin(attempt);                              // resets the counter
 *
 * A blocked attempt throws `LoginBlockedError` whose message is the encoded code
 * (`ACCOUNT_LOCKED:12`, `IP_RATE_LIMITED:5`): NextAuth returns it to the login page as `error`,
 * which shows the Spanish message from lockout.ts.
 */
import 'server-only';
import { currentLoginClientIp } from '../login-audit/recorder';
import { encodeLoginError, lockIdentifier, type LoginErrorCode, type PasswordProvider } from './lockout';
import { checkLoginAllowed, clearLoginFailures, isIdentifierLocked, recordLoginFailure } from './lockout-store';
import { scheduleAccountLockedNotice } from './notify';
import type { SecuritySettings } from './settings';
import { getSecuritySettings } from './settings-store';

export class LoginBlockedError extends Error {
  constructor(
    public readonly code: LoginErrorCode,
    public readonly minutes: number | null
  ) {
    super(encodeLoginError(code, minutes));
    this.name = 'LoginBlockedError';
  }
}

export interface PasswordAttempt {
  provider: PasswordProvider;
  identifier: string | null;
  clientIp: string | null;
  settings: SecuritySettings;
}

export async function beginPasswordLogin(provider: PasswordProvider, rawIdentifier: string | null | undefined): Promise<PasswordAttempt> {
  const settings = await getSecuritySettings();
  const attempt: PasswordAttempt = {
    provider,
    identifier: lockIdentifier(provider, rawIdentifier),
    clientIp: currentLoginClientIp(),
    settings,
  };
  const gate = await checkLoginAllowed({ identifier: attempt.identifier, clientIp: attempt.clientIp, settings });
  if (!gate.allowed) throw new LoginBlockedError(gate.code, gate.minutes);
  return attempt;
}

export async function failPasswordLogin(
  attempt: PasswordAttempt,
  user: { id?: string | null; email?: string | null; name?: string | null } | null | undefined
): Promise<void> {
  const outcome = await recordLoginFailure({
    identifier: attempt.identifier,
    userId: user?.id ?? null,
    clientIp: attempt.clientIp,
    provider: attempt.provider,
    settings: attempt.settings,
  });
  if (outcome.locked && attempt.identifier) {
    scheduleAccountLockedNotice(
      {
        identifier: attempt.identifier,
        userId: user?.id ?? null,
        userEmail: user?.email ?? null,
        userName: user?.name ?? null,
        lockedUntil: outcome.lockedUntil,
        failedAttempts: outcome.failedAttempts,
        clientIp: attempt.clientIp,
      },
      attempt.settings
    );
  }
}

export async function succeedPasswordLogin(attempt: PasswordAttempt): Promise<void> {
  await clearLoginFailures(attempt.identifier);
}

/**
 * Microsoft (Entra ID) and passkeys: they do not use the password, so by default a lock does
 * not stop them (setting lockoutBlocksSso = false). When the setting is on, a locked email is
 * refused there too. Returns the error to throw, or null.
 */
export async function ssoBlockedByLock(email: string | null | undefined): Promise<LoginBlockedError | null> {
  const settings = await getSecuritySettings();
  if (!settings.lockoutBlocksSso || settings.maxFailedAttempts <= 0) return null;
  const status = await isIdentifierLocked(lockIdentifier('credentials', email));
  return status.locked ? new LoginBlockedError('ACCOUNT_LOCKED', status.minutes) : null;
}
