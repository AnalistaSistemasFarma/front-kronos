/**
 * Every password path through the store: policy, history (hashes only), forced change flags,
 * and the expiry clock that starts at the first login after the deploy.
 */
import bcrypt from 'bcryptjs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createFakePrisma } from './fake-prisma';

const state = vi.hoisted(() => ({
  db: null as unknown as ReturnType<typeof import('./fake-prisma').createFakePrisma>,
  settings: null as unknown as import('../settings').SecuritySettings,
}));
vi.mock('../../../prisma', () => ({
  get prisma() {
    return state.db;
  },
}));
vi.mock('../settings-store', () => ({ getSecuritySettings: async () => state.settings }));

import { DEFAULT_SECURITY_SETTINGS } from '../settings';
import {
  PasswordPolicyError,
  assertPasswordPolicy,
  changeUserPassword,
  isPasswordReused,
  passwordChangeRequiredAtLogin,
  readCredentialState,
} from '../password-store';

const USER = 'u-1';

beforeEach(async () => {
  state.db = createFakePrisma();
  state.settings = { ...DEFAULT_SECURITY_SETTINGS, passwordHistoryCount: 3 };
  state.db.users.set(USER, { id: USER, password: await bcrypt.hash('Inicial#2026', 4) });
});

describe('password store', () => {
  it('admin create path: policy check without a user (throws the Spanish list)', () => {
    expect(() => assertPasswordPolicy('corta', state.settings)).toThrow(PasswordPolicyError);
    expect(() => assertPasswordPolicy('Correcta#2026', state.settings)).not.toThrow();
  });

  it('self change: stores the bcrypt hash, a history row (hash only) and clears the forced flag', async () => {
    state.db.states.set(USER, { id_user: USER, must_change_password: true, must_change_reason: 'admin_reset', password_changed_at: null });
    await changeUserPassword({ userId: USER, newPassword: 'Nueva#Clave1', actorEmail: 'ana@x.com', action: 'self_change' });
    const user = state.db.users.get(USER)!;
    expect(await bcrypt.compare('Nueva#Clave1', user.password!)).toBe(true);
    expect(state.db.history).toHaveLength(1);
    expect(state.db.history[0]!.password_hash).toBe(user.password);
    expect(JSON.stringify(state.db.history)).not.toContain('Nueva#Clave1');
    expect(state.db.states.get(USER)).toMatchObject({ must_change_password: false, must_change_reason: null });
    expect((await readCredentialState(USER))?.passwordChangedAt).toBeInstanceOf(Date);
  });

  it('admin reset: forces the change at the next login (setting on) or not (setting off)', async () => {
    await changeUserPassword({ userId: USER, newPassword: 'Reset#Clave1', actorEmail: 'admin@x.com', action: 'admin_reset' });
    expect(state.db.states.get(USER)).toMatchObject({ must_change_password: true, must_change_reason: 'admin_reset' });
    state.settings = { ...state.settings, forceChangeAfterAdminReset: false };
    await changeUserPassword({ userId: USER, newPassword: 'Reset#Clave2', actorEmail: 'admin@x.com', action: 'admin_reset' });
    expect(state.db.states.get(USER)).toMatchObject({ must_change_password: false });
  });

  it('history: the current password and the last N cannot be reused; older ones can', async () => {
    await expect(changeUserPassword({ userId: USER, newPassword: 'Inicial#2026', actorEmail: 'a@x.com', action: 'self_change' })).rejects.toThrow(
      /últimas 3/
    );
    for (const p of ['Clave#0001', 'Clave#0002', 'Clave#0003', 'Clave#0004']) {
      await changeUserPassword({ userId: USER, newPassword: p, actorEmail: 'a@x.com', action: 'self_change' });
      await new Promise((r) => setTimeout(r, 2));
    }
    expect(await isPasswordReused(USER, 'Clave#0004', 3, state.db as never)).toBe(true);
    expect(await isPasswordReused(USER, 'Clave#0002', 3, state.db as never)).toBe(true);
    expect(await isPasswordReused(USER, 'Clave#0001', 3, state.db as never)).toBe(false);
    expect(await isPasswordReused(USER, 'Clave#0004', 0, state.db as never)).toBe(false);
  }, 30_000);

  it('policy violations never touch the database', async () => {
    await expect(changeUserPassword({ userId: USER, newPassword: 'sinmayus#1', actorEmail: 'a@x.com', action: 'admin_reset' })).rejects.toBeInstanceOf(
      PasswordPolicyError
    );
    expect(state.db.history).toHaveLength(0);
    expect(state.db.states.size).toBe(0);
  });

  it('login: no state row starts the expiry clock and forces nothing (safe on deploy day)', async () => {
    state.settings = { ...state.settings, passwordExpiryDays: 90 };
    expect(await passwordChangeRequiredAtLogin(USER, state.settings)).toBeNull();
    expect(state.db.states.get(USER)).toMatchObject({ must_change_password: false });
    expect(state.db.states.get(USER)!.password_changed_at).toBeInstanceOf(Date);
  });

  it('login: expired password and explicit flags are reported', async () => {
    const old = new Date(Date.now() - 100 * 86_400_000);
    state.db.states.set(USER, { id_user: USER, password_changed_at: old, must_change_password: false, must_change_reason: null });
    expect(await passwordChangeRequiredAtLogin(USER, { ...state.settings, passwordExpiryDays: 90 })).toBe('expired');
    expect(await passwordChangeRequiredAtLogin(USER, { ...state.settings, passwordExpiryDays: 0 })).toBeNull();
    state.db.states.set(USER, { id_user: USER, password_changed_at: new Date(), must_change_password: true, must_change_reason: 'first_login' });
    expect(await passwordChangeRequiredAtLogin(USER, state.settings)).toBe('first_login');
  });

  it('login fails open when the state table is missing', async () => {
    state.db.userCredentialState.findUnique = async () => {
      throw new Error('Invalid object name dbo.user_credential_state');
    };
    const spy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    expect(await passwordChangeRequiredAtLogin(USER, state.settings)).toBeNull();
    spy.mockRestore();
  });
});
