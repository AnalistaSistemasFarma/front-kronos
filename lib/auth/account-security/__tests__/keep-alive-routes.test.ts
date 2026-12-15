import { describe, expect, it } from 'vitest';
import {
  DEFAULT_KEEP_ALIVE_PATHS,
  guardTick,
  heartbeatRenewsAbsolute,
  isKeepAlivePath,
  keepAliveConfigFromEnv,
  parseKeepAlivePaths,
  parseRenewsAbsolute,
} from '../keep-alive-routes';
import { absoluteExpiresAt, sessionExpiry } from '../session-policy';
import { accountSecurityGate } from '../middleware-gate';

const LOGBOOK = DEFAULT_KEEP_ALIVE_PATHS[0];
const NOW = Date.parse('2026-12-15T13:00:00Z');
const min = (n: number) => n * 60_000;
const hours = (n: number) => n * 3_600_000;

describe('keep-alive route configuration', () => {
  it('defaults to the process logbook when the variable is unset', () => {
    expect(parseKeepAlivePaths(undefined)).toEqual([LOGBOOK]);
    expect(keepAliveConfigFromEnv({})).toEqual({ paths: [LOGBOOK], renewsAbsolute: true });
  });

  it('"none" or blank turns the exception off', () => {
    expect(parseKeepAlivePaths('none')).toEqual([]);
    expect(parseKeepAlivePaths('  ')).toEqual([]);
  });

  it('parses a list, trims, drops trailing slashes and duplicates, rejects "/" and bad values', () => {
    expect(parseKeepAlivePaths(' /a/b/ , /c ,/a/b, /, x, /bad path, /ok?q=1')).toEqual(['/a/b', '/c']);
  });

  it('renews the absolute limit by default; "false" keeps it', () => {
    expect(parseRenewsAbsolute(undefined)).toBe(true);
    expect(parseRenewsAbsolute('true')).toBe(true);
    expect(parseRenewsAbsolute('false')).toBe(false);
    expect(parseRenewsAbsolute('0')).toBe(false);
  });

  it('matches the prefix and its sub-routes only', () => {
    const paths = [LOGBOOK];
    expect(isKeepAlivePath(LOGBOOK, paths)).toBe(true);
    expect(isKeepAlivePath(`${LOGBOOK}/42`, paths)).toBe(true);
    expect(isKeepAlivePath(`${LOGBOOK}/42/informe?x=1`, paths)).toBe(true);
    expect(isKeepAlivePath(`${LOGBOOK}-other`, paths)).toBe(false);
    expect(isKeepAlivePath('/process/sales', paths)).toBe(false);
    expect(isKeepAlivePath('/', paths)).toBe(false);
    expect(isKeepAlivePath(null, paths)).toBe(false);
    expect(isKeepAlivePath(LOGBOOK, [])).toBe(false);
  });
});

describe('server: keep-alive heartbeat', () => {
  const config = { paths: [LOGBOOK], renewsAbsolute: true };

  it('renews only for a path in the server list', () => {
    expect(heartbeatRenewsAbsolute({ activity: true, keepAlivePath: `${LOGBOOK}/7` }, config)).toBe(true);
    expect(heartbeatRenewsAbsolute({ activity: true, keepAlivePath: '/process/sales' }, config)).toBe(false);
    expect(heartbeatRenewsAbsolute({ activity: true }, config)).toBe(false);
    expect(heartbeatRenewsAbsolute(null, config)).toBe(false);
    expect(heartbeatRenewsAbsolute({ keepAlivePath: 42 }, config)).toBe(false);
  });

  it('never renews when the absolute renewal is off', () => {
    expect(heartbeatRenewsAbsolute({ keepAlivePath: LOGBOOK }, { ...config, renewsAbsolute: false })).toBe(false);
  });

  it('the absolute limit counts from the last renewal', () => {
    const limits = { idleTimeoutMinutes: 30, absoluteSessionHours: 12 };
    const authAt = NOW - hours(30);
    expect(sessionExpiry({ authAt, lastActivityAt: NOW - min(1) }, limits, NOW)).toBe('absolute');
    expect(sessionExpiry({ authAt, lastActivityAt: NOW - min(1), renewedAt: NOW - min(1) }, limits, NOW)).toBeNull();
    expect(absoluteExpiresAt(authAt, limits, NOW)).toBe(NOW + hours(12));
    // A renewal older than the sign-in is ignored.
    expect(absoluteExpiresAt(NOW, limits, NOW - hours(1))).toBe(NOW + hours(12));
  });

  it('middleware: a renewed token is not sent to the login; an old one without renewal is', () => {
    const token = { authAt: NOW - hours(30), lastActivityAt: NOW - min(1), idleTimeoutMinutes: 30, absoluteSessionHours: 12 };
    expect(accountSecurityGate({ token, pathname: LOGBOOK, authorization: null, now: NOW })).toEqual({ action: 'login', reason: 'absolute' });
    expect(
      accountSecurityGate({ token: { ...token, sessionRenewedAt: NOW - min(1) }, pathname: LOGBOOK, authorization: null, now: NOW })
    ).toEqual({ action: 'next' });
  });
});

describe('browser: idle guard tick (short idle time, 1 minute)', () => {
  const base = {
    now: NOW,
    keepAliveRenewsAbsolute: true,
    idleTimeoutMinutes: 1,
    idleWarningSeconds: 10,
    sessionAbsoluteEnd: NOW + hours(1),
  };

  it('another route closes the session after the idle time', () => {
    expect(guardTick({ ...base, keepAlive: false, idleMs: 55_000 })).toEqual({ action: 'warning', secondsLeft: 5 });
    expect(guardTick({ ...base, keepAlive: false, idleMs: min(1) })).toEqual({ action: 'logout', reason: 'idle' });
    expect(guardTick({ ...base, keepAlive: false, idleMs: 1_000 })).toEqual({ action: 'active' });
  });

  it('the logbook route never closes for inactivity, not even after a day', () => {
    expect(guardTick({ ...base, keepAlive: true, idleMs: min(1) })).toEqual({ action: 'keep-alive' });
    expect(guardTick({ ...base, keepAlive: true, idleMs: hours(24) })).toEqual({ action: 'keep-alive' });
  });

  it('absolute limit: skipped on the logbook when renewed, enforced elsewhere and when renewal is off', () => {
    const late = { ...base, now: NOW + hours(2), idleMs: 0 };
    expect(guardTick({ ...late, keepAlive: true })).toEqual({ action: 'keep-alive' });
    expect(guardTick({ ...late, keepAlive: true, keepAliveRenewsAbsolute: false })).toEqual({ action: 'logout', reason: 'absolute' });
    expect(guardTick({ ...late, keepAlive: false })).toEqual({ action: 'logout', reason: 'absolute' });
  });

  it('another tab uses the absolute end renewed by the logbook tab', () => {
    const late = { ...base, now: NOW + hours(2), idleMs: 0, keepAlive: false };
    expect(guardTick({ ...late, renewedAbsoluteEnd: NOW + hours(13) })).toEqual({ action: 'active' });
    expect(guardTick({ ...late, renewedAbsoluteEnd: 0 })).toEqual({ action: 'logout', reason: 'absolute' });
  });

  it('idle timeout off: no idle logout anywhere', () => {
    expect(guardTick({ ...base, idleTimeoutMinutes: 0, keepAlive: false, idleMs: hours(5) })).toEqual({ action: 'active' });
  });
});
