import { describe, expect, it } from 'vitest';
import {
  DEFAULT_SECURITY_SETTINGS,
  SECURITY_SETTING_DEFINITIONS,
  SecuritySettingsValidationError,
  diffSettings,
  patchToColumns,
  settingsFromRow,
  validateMergedSettings,
  validateSettingsPatch,
} from '../settings';

describe('account security settings', () => {
  it('has one definition per setting, unique columns, and defaults inside the bounds', () => {
    const keys = Object.keys(DEFAULT_SECURITY_SETTINGS).sort();
    expect(SECURITY_SETTING_DEFINITIONS.map((d) => d.key).sort()).toEqual(keys);
    expect(new Set(SECURITY_SETTING_DEFINITIONS.map((d) => d.column)).size).toBe(keys.length);
    for (const def of SECURITY_SETTING_DEFINITIONS) {
      const value = DEFAULT_SECURITY_SETTINGS[def.key];
      if (def.spec.kind === 'number') {
        expect(typeof value).toBe('number');
        expect(value).toBeGreaterThanOrEqual(def.spec.min);
        expect(value).toBeLessThanOrEqual(def.spec.max);
      } else {
        expect(typeof value).toBe('boolean');
      }
    }
  });

  it('defaults match the request: 5 attempts, 15 min window, 15 min lock, 30 min idle, 8 chars, never expires', () => {
    expect(DEFAULT_SECURITY_SETTINGS).toMatchObject({
      maxFailedAttempts: 5,
      failureWindowMinutes: 15,
      lockoutMinutes: 15,
      idleTimeoutMinutes: 30,
      passwordMinLength: 8,
      passwordExpiryDays: 0,
      lockoutBlocksSso: false,
    });
  });

  it('validates a patch: accepts valid values, rejects unknown keys, wrong types and out of range values', () => {
    expect(validateSettingsPatch({ maxFailedAttempts: 3, lockoutBlocksSso: true })).toEqual({ maxFailedAttempts: 3, lockoutBlocksSso: true });
    expect(() => validateSettingsPatch({ nope: 1 })).toThrow(SecuritySettingsValidationError);
    expect(() => validateSettingsPatch({ maxFailedAttempts: '5' })).toThrow(/entero/);
    expect(() => validateSettingsPatch({ maxFailedAttempts: 2.5 })).toThrow(/entero/);
    expect(() => validateSettingsPatch({ passwordMinLength: 4 })).toThrow(/entre 8 y 128/);
    expect(() => validateSettingsPatch({ lockoutBlocksSso: 1 })).toThrow(/sí o no/);
    expect(() => validateSettingsPatch(null)).toThrow(SecuritySettingsValidationError);
    expect(() => validateSettingsPatch([1])).toThrow(SecuritySettingsValidationError);
  });

  it('collects every error of the patch', () => {
    try {
      validateSettingsPatch({ maxFailedAttempts: -1, idleTimeoutMinutes: 99999 });
      expect.unreachable();
    } catch (error) {
      expect((error as SecuritySettingsValidationError).errors).toHaveLength(2);
    }
  });

  it('cross-field rules: the warning must fit in the idle time and idle <= absolute session', () => {
    expect(() => validateMergedSettings({ ...DEFAULT_SECURITY_SETTINGS })).not.toThrow();
    expect(() => validateMergedSettings({ ...DEFAULT_SECURITY_SETTINGS, idleTimeoutMinutes: 1, idleWarningSeconds: 60 })).toThrow(/aviso/);
    expect(() => validateMergedSettings({ ...DEFAULT_SECURITY_SETTINGS, idleTimeoutMinutes: 0, idleWarningSeconds: 600 })).not.toThrow();
    expect(() => validateMergedSettings({ ...DEFAULT_SECURITY_SETTINGS, idleTimeoutMinutes: 120, absoluteSessionHours: 1 })).toThrow(/duración máxima/);
    expect(() => validateMergedSettings({ ...DEFAULT_SECURITY_SETTINGS, idleTimeoutMinutes: 120, absoluteSessionHours: 0 })).not.toThrow();
  });

  it('diff only lists the real changes, with column names and text values for the audit', () => {
    const changes = diffSettings(DEFAULT_SECURITY_SETTINGS, { maxFailedAttempts: 5, lockoutMinutes: 0, lockoutBlocksSso: true });
    expect(changes).toEqual([
      { key: 'lockoutMinutes', column: 'lockout_minutes', oldValue: '15', newValue: '0' },
      { key: 'lockoutBlocksSso', column: 'lockout_blocks_sso', oldValue: 'false', newValue: 'true' },
    ]);
  });

  it('reads a database row with defaults for missing or invalid values (bit as 0/1 too)', () => {
    expect(settingsFromRow(null)).toEqual(DEFAULT_SECURITY_SETTINGS);
    const s = settingsFromRow({ max_failed_attempts: 3, lockout_blocks_sso: 1, idle_timeout_minutes: -5, password_min_length: null });
    expect(s.maxFailedAttempts).toBe(3);
    expect(s.lockoutBlocksSso).toBe(true);
    expect(s.idleTimeoutMinutes).toBe(DEFAULT_SECURITY_SETTINGS.idleTimeoutMinutes);
    expect(s.passwordMinLength).toBe(DEFAULT_SECURITY_SETTINGS.passwordMinLength);
  });

  it('maps a patch to database columns', () => {
    expect(patchToColumns({ idleTimeoutMinutes: 10, forceChangeAfterAdminReset: false })).toEqual({
      idle_timeout_minutes: 10,
      force_change_after_reset: false,
    });
  });
});
