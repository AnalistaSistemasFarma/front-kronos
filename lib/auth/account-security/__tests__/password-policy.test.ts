import { describe, expect, it } from 'vitest';
import {
  allowedDuringForcedChange,
  describePasswordPolicy,
  forcedChangeAfter,
  passwordChangeRequirement,
  passwordPolicyFromSettings,
  validatePassword,
} from '../password-policy';
import { DEFAULT_SECURITY_SETTINGS } from '../settings';

const policy = passwordPolicyFromSettings(DEFAULT_SECURITY_SETTINGS);

describe('password policy', () => {
  it('default policy: 8 chars, upper, lower, digit and symbol', () => {
    expect(validatePassword('Clave#2026', policy)).toEqual([]);
    expect(validatePassword('clave#2026', policy)).toEqual(['Debe incluir al menos una letra mayúscula.']);
    expect(validatePassword('CLAVE#2026', policy)).toEqual(['Debe incluir al menos una letra minúscula.']);
    expect(validatePassword('Clave#abcd', policy)).toEqual(['Debe incluir al menos un número.']);
    expect(validatePassword('Clave2026', policy)).toEqual(['Debe incluir al menos un carácter especial (por ejemplo ! @ # $ %).']);
    expect(validatePassword('Cl#1', policy)).toEqual(['Debe tener al menos 8 caracteres.']);
    expect(validatePassword('', policy)).toEqual(['La contraseña es obligatoria.']);
    expect(validatePassword(undefined, policy)).toEqual(['La contraseña es obligatoria.']);
  });

  it('every rule follows the settings', () => {
    const loose = { ...policy, passwordMinLength: 12, passwordRequireSymbol: false, passwordRequireDigit: false };
    expect(validatePassword('Clavelarguisima', loose)).toEqual([]);
    expect(validatePassword('Clave#2026', loose)).toEqual(['Debe tener al menos 12 caracteres.']);
  });

  it('rejects more than 72 bytes (bcrypt limit) and leading or trailing spaces', () => {
    expect(validatePassword(`Aa1#${'x'.repeat(80)}`, policy)).toContain('No puede superar 72 caracteres.');
    expect(validatePassword(' Clave#2026', policy)).toContain('No puede empezar ni terminar con espacios.');
  });

  it('describes the rules in Spanish for the forms', () => {
    const lines = describePasswordPolicy({ ...policy, passwordExpiryDays: 90 });
    expect(lines[0]).toBe('Mínimo 8 caracteres.');
    expect(lines).toContain('No puede repetir ninguna de sus últimas 5 contraseñas.');
    expect(lines).toContain('Vence cada 90 días.');
  });

  it('change requirement: explicit flag first, then expiry; no state = nothing pending', () => {
    const now = new Date('2026-12-10T12:00:00Z');
    const days = (n: number) => new Date(now.getTime() - n * 86_400_000);
    expect(passwordChangeRequirement(null, { passwordExpiryDays: 90 }, now)).toBeNull();
    expect(
      passwordChangeRequirement({ passwordChangedAt: now, mustChangePassword: true, mustChangeReason: 'first_login' }, { passwordExpiryDays: 0 }, now)
    ).toBe('first_login');
    expect(
      passwordChangeRequirement({ passwordChangedAt: now, mustChangePassword: true, mustChangeReason: 'admin_reset' }, { passwordExpiryDays: 0 }, now)
    ).toBe('admin_reset');
    expect(
      passwordChangeRequirement({ passwordChangedAt: days(91), mustChangePassword: false, mustChangeReason: null }, { passwordExpiryDays: 90 }, now)
    ).toBe('expired');
    expect(
      passwordChangeRequirement({ passwordChangedAt: days(89), mustChangePassword: false, mustChangeReason: null }, { passwordExpiryDays: 90 }, now)
    ).toBeNull();
    expect(
      passwordChangeRequirement({ passwordChangedAt: days(900), mustChangePassword: false, mustChangeReason: null }, { passwordExpiryDays: 0 }, now)
    ).toBeNull();
  });

  it('forced change after admin create / reset follows the settings; self change never forces', () => {
    expect(forcedChangeAfter('admin_create', DEFAULT_SECURITY_SETTINGS)).toBe('first_login');
    expect(forcedChangeAfter('admin_reset', DEFAULT_SECURITY_SETTINGS)).toBe('admin_reset');
    expect(forcedChangeAfter('self_change', DEFAULT_SECURITY_SETTINGS)).toBeNull();
    expect(forcedChangeAfter('admin_create', { ...DEFAULT_SECURITY_SETTINGS, forceChangeOnFirstLogin: false })).toBeNull();
    expect(forcedChangeAfter('admin_reset', { ...DEFAULT_SECURITY_SETTINGS, forceChangeAfterAdminReset: false })).toBeNull();
  });

  it('during a forced change only the change page and its APIs are allowed', () => {
    for (const p of ['/change-password', '/api/auth/session', '/api/auth/signout', '/api/profile/change-password', '/api/account-security/password-policy']) {
      expect(allowedDuringForcedChange(p)).toBe(true);
    }
    for (const p of ['/home', '/api/users', '/api/profile', '/process/x', '/api/authx']) {
      expect(allowedDuringForcedChange(p)).toBe(false);
    }
  });
});
