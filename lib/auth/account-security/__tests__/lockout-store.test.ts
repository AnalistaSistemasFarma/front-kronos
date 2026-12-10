/**
 * Account lockout against an in-memory database: lock after N failures inside the window,
 * window expiry, lock expiry, admin unlock, per-IP limit, unknown identifiers and fail-open.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createFakePrisma } from './fake-prisma';

const state = vi.hoisted(() => ({ db: null as unknown as ReturnType<typeof import('./fake-prisma').createFakePrisma> }));
vi.mock('../../../prisma', () => ({
  get prisma() {
    return state.db;
  },
}));

import { DEFAULT_SECURITY_SETTINGS, type SecuritySettings } from '../settings';
import {
  checkLoginAllowed,
  clearLoginFailures,
  getActiveLocks,
  isIdentifierLocked,
  recordLoginFailure,
  unlockIdentifier,
} from '../lockout-store';

const T0 = new Date('2026-12-10T15:00:00Z');
const at = (min: number) => new Date(T0.getTime() + min * 60_000);
const settings: SecuritySettings = { ...DEFAULT_SECURITY_SETTINGS };
const ID = 'ana@gsslatam.com';

async function fail(times: number, opts: { identifier?: string; ip?: string; startMin?: number; s?: SecuritySettings } = {}) {
  let last;
  for (let i = 0; i < times; i++) {
    last = await recordLoginFailure({
      identifier: opts.identifier ?? ID,
      userId: 'u1',
      clientIp: opts.ip ?? '10.0.0.1',
      provider: 'credentials',
      settings: opts.s ?? settings,
      now: at((opts.startMin ?? 0) + i * 0.1),
    });
  }
  return last!;
}

describe('account lockout store', () => {
  beforeEach(() => {
    state.db = createFakePrisma();
  });

  it('locks on the 5th failure inside 15 minutes and refuses even before checking the password', async () => {
    const fourth = await fail(4);
    expect(fourth.locked).toBe(false);
    expect(await checkLoginAllowed({ identifier: ID, clientIp: '10.0.0.1', settings, now: at(1) })).toEqual({ allowed: true });
    const fifth = await fail(1, { startMin: 1 });
    expect(fifth).toMatchObject({ locked: true, failedAttempts: 5 });
    expect(fifth.lockedUntil).toEqual(at(16));
    const gate = await checkLoginAllowed({ identifier: ID, clientIp: '10.0.0.9', settings, now: at(2) });
    expect(gate).toEqual({ allowed: false, code: 'ACCOUNT_LOCKED', minutes: 14 });
    // The counted failures are cleared once locked: a fresh count after the lock ends.
    expect(state.db.failures.filter((f) => f.identifier === ID)).toHaveLength(0);
  });

  it('failures that leave the window do not count (sliding window)', async () => {
    await fail(4, { startMin: 0 });
    // 20 minutes later the first four are outside the 15 minute window.
    const outcome = await fail(1, { startMin: 20 });
    expect(outcome.locked).toBe(false);
    expect(outcome.failedAttempts).toBe(1);
  });

  it('the lock ends by itself after lockoutMinutes and is removed lazily', async () => {
    await fail(5);
    expect((await checkLoginAllowed({ identifier: ID, clientIp: null, settings, now: at(10) })).allowed).toBe(false);
    expect(await checkLoginAllowed({ identifier: ID, clientIp: null, settings, now: at(16) })).toEqual({ allowed: true });
    expect(state.db.locks.size).toBe(0);
  });

  it('lockoutMinutes = 0 keeps the account locked until an administrator unlocks it', async () => {
    const s = { ...settings, lockoutMinutes: 0 };
    await fail(5, { s });
    const gate = await checkLoginAllowed({ identifier: ID, clientIp: null, settings: s, now: at(60 * 24 * 30) });
    expect(gate).toEqual({ allowed: false, code: 'ACCOUNT_LOCKED', minutes: null });
    expect(await unlockIdentifier({ identifier: ID, userId: 'u1', actorEmail: 'admin@gsslatam.com' })).toBe(true);
    expect(await checkLoginAllowed({ identifier: ID, clientIp: null, settings: s, now: at(60 * 24 * 30) })).toEqual({ allowed: true });
    expect(state.db.userAudit.at(-1)).toMatchObject({ user_id: 'u1', action: 'ACCOUNT_UNLOCK', performed_by: 'admin@gsslatam.com' });
  });

  it('unlock of an account without a lock answers false and still leaves the audit row', async () => {
    expect(await unlockIdentifier({ identifier: ID, userId: 'u1', actorEmail: 'admin@gsslatam.com' })).toBe(false);
    expect(state.db.userAudit).toHaveLength(1);
  });

  it('a success clears the counter', async () => {
    await fail(4);
    await clearLoginFailures(ID);
    expect((await fail(1, { startMin: 1 })).failedAttempts).toBe(1);
  });

  it('unknown identifiers are locked the same way (no account enumeration)', async () => {
    const outcome = await fail(5, { identifier: 'no.existe@gsslatam.com' });
    expect(outcome.locked).toBe(true);
    expect((await checkLoginAllowed({ identifier: 'no.existe@gsslatam.com', clientIp: null, settings, now: at(1) })).allowed).toBe(false);
  });

  it('maxFailedAttempts = 0 turns the lockout off', async () => {
    const s = { ...settings, maxFailedAttempts: 0 };
    const outcome = await fail(20, { s });
    expect(outcome.locked).toBe(false);
    expect((await checkLoginAllowed({ identifier: ID, clientIp: null, settings: s, now: at(3) })).allowed).toBe(true);
  });

  it('per-IP limit: many accounts from one IP are rate-limited; other IPs are not', async () => {
    const s = { ...settings, ipMaxFailedAttempts: 6 };
    for (let i = 0; i < 6; i++) await fail(1, { identifier: `user${i}@x.com`, ip: '200.1.1.1', startMin: i * 0.1, s });
    const gate = await checkLoginAllowed({ identifier: 'other@x.com', clientIp: '200.1.1.1', settings: s, now: at(1) });
    expect(gate).toMatchObject({ allowed: false, code: 'IP_RATE_LIMITED' });
    expect((gate as { minutes: number }).minutes).toBe(14);
    expect((await checkLoginAllowed({ identifier: 'other@x.com', clientIp: '200.1.1.2', settings: s, now: at(1) })).allowed).toBe(true);
    // Unknown IP (proxy did not send it): no IP limit.
    expect((await checkLoginAllowed({ identifier: 'other@x.com', clientIp: null, settings: s, now: at(1) })).allowed).toBe(true);
  });

  it('two simultaneous lock attempts create a single lock (one notice)', async () => {
    await fail(4);
    const base = { identifier: ID, userId: 'u1', clientIp: null, provider: 'credentials' as const, settings, now: at(1) };
    const [a, b] = await Promise.all([recordLoginFailure(base), recordLoginFailure(base)]);
    expect([a.locked, b.locked].filter(Boolean)).toHaveLength(1);
    expect(state.db.locks.size).toBe(1);
  });

  it('lists active locks and answers isIdentifierLocked', async () => {
    await fail(5);
    const map = await getActiveLocks([ID.toUpperCase(), 'b@x.com'], at(1));
    expect([...map.keys()]).toEqual([ID]);
    expect(await isIdentifierLocked(ID, at(1))).toEqual({ locked: true, minutes: 15 });
    expect(await isIdentifierLocked(null)).toEqual({ locked: false, minutes: null });
  });

  it('fails open: a database error never blocks or breaks the login', async () => {
    state.db.loginLockout.findUnique = async () => {
      throw new Error('Invalid object name dbo.login_lockout');
    };
    state.db.loginFailure.create = async () => {
      throw new Error('Invalid object name dbo.login_failure');
    };
    const spy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    expect(await checkLoginAllowed({ identifier: ID, clientIp: '1.1.1.1', settings })).toEqual({ allowed: true });
    expect(await recordLoginFailure({ identifier: ID, userId: null, clientIp: null, provider: 'credentials', settings })).toEqual({
      locked: false,
      lockedUntil: null,
      failedAttempts: 0,
    });
    expect(await isIdentifierLocked(ID)).toEqual({ locked: false, minutes: null });
    spy.mockRestore();
  });
});
