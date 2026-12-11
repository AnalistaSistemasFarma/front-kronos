import { describe, expect, it } from 'vitest';
import {
  decodeLoginError,
  encodeLoginError,
  ipLimitDecision,
  isLockActive,
  lockIdentifier,
  lockUntil,
  loginErrorMessage,
  remainingMinutes,
  shouldLock,
  windowStart,
} from '../lockout';
import { DEFAULT_SECURITY_SETTINGS } from '../settings';

const now = new Date('2026-12-10T15:00:00Z');
const minutes = (n: number) => new Date(now.getTime() + n * 60_000);

describe('account lockout rules', () => {
  it('normalizes identifiers: lower-case email, nit: prefix for suppliers, null when empty', () => {
    expect(lockIdentifier('credentials', '  Ana.Perez@GSSLATAM.com ')).toBe('ana.perez@gsslatam.com');
    expect(lockIdentifier('supplier-nit', '900123456')).toBe('nit:900123456');
    expect(lockIdentifier('credentials', '   ')).toBeNull();
    expect(lockIdentifier('credentials', undefined)).toBeNull();
  });

  it('locks when the failures inside the window reach the limit; 0 attempts = lockout off', () => {
    expect(shouldLock(4, DEFAULT_SECURITY_SETTINGS)).toBe(false);
    expect(shouldLock(5, DEFAULT_SECURITY_SETTINGS)).toBe(true);
    expect(shouldLock(50, { maxFailedAttempts: 0 })).toBe(false);
    expect(windowStart({ failureWindowMinutes: 15 }, now)).toEqual(minutes(-15));
  });

  it('lock duration: N minutes, or no end when lockoutMinutes = 0 (admin unlock)', () => {
    expect(lockUntil({ lockoutMinutes: 15 }, now)).toEqual(minutes(15));
    expect(lockUntil({ lockoutMinutes: 0 }, now)).toBeNull();
  });

  it('a lock is active until it ends; a lock without end stays active', () => {
    expect(isLockActive(null, now)).toBe(false);
    expect(isLockActive({ lockedAt: minutes(-1), lockedUntil: minutes(1) }, now)).toBe(true);
    expect(isLockActive({ lockedAt: minutes(-20), lockedUntil: minutes(-5) }, now)).toBe(false);
    expect(isLockActive({ lockedAt: minutes(-999), lockedUntil: null }, now)).toBe(true);
  });

  it('remaining minutes round up and are at least 1', () => {
    expect(remainingMinutes(minutes(14.2), now)).toBe(15);
    expect(remainingMinutes(new Date(now.getTime() + 5_000), now)).toBe(1);
    expect(remainingMinutes(null, now)).toBeNull();
  });

  it('per-IP limit: limited at the threshold until the oldest failure leaves the window', () => {
    const s = { ipMaxFailedAttempts: 30, failureWindowMinutes: 15 };
    expect(ipLimitDecision(29, minutes(-10), s, now)).toEqual({ limited: false });
    expect(ipLimitDecision(30, minutes(-10), s, now)).toEqual({ limited: true, minutes: 5 });
    expect(ipLimitDecision(999, minutes(-10), { ...s, ipMaxFailedAttempts: 0 }, now)).toEqual({ limited: false });
  });

  it('encodes and decodes the error code sent to the login page', () => {
    expect(encodeLoginError('ACCOUNT_LOCKED', 12)).toBe('ACCOUNT_LOCKED:12');
    expect(encodeLoginError('ACCOUNT_LOCKED', null)).toBe('ACCOUNT_LOCKED:admin');
    expect(decodeLoginError('IP_RATE_LIMITED:3')).toEqual({ code: 'IP_RATE_LIMITED', minutes: 3 });
    expect(decodeLoginError('ACCOUNT_LOCKED:admin')).toEqual({ code: 'ACCOUNT_LOCKED', minutes: null });
    expect(decodeLoginError('CredentialsSignin')).toBeNull();
    expect(decodeLoginError('ACCOUNT_LOCKED:<script>')).toBeNull();
  });

  it('Spanish messages show the minutes left and never say whether the account exists', () => {
    const locked = loginErrorMessage('ACCOUNT_LOCKED:1')!;
    expect(locked).toContain('1 minuto.');
    expect(loginErrorMessage('ACCOUNT_LOCKED:12')).toContain('12 minutos');
    expect(loginErrorMessage('ACCOUNT_LOCKED:admin')).toContain('administrador');
    expect(loginErrorMessage('IP_RATE_LIMITED:4')).toContain('4 minutos');
    expect(loginErrorMessage('CredentialsSignin')).toBeNull();
    for (const m of [locked, loginErrorMessage('ACCOUNT_LOCKED:admin')!]) {
      expect(m).not.toMatch(/no existe|existe|registrad/i);
      expect(m).not.toMatch(/[«»]/);
    }
  });
});
