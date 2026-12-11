import { describe, expect, it } from 'vitest';
import {
  IDLE_SERVER_GRACE_MS,
  SessionExpiredError,
  absoluteExpiresAt,
  idleStage,
  isSessionExpiredError,
  logoutReasonMessage,
  sessionExpiry,
} from '../session-policy';

const NOW = Date.parse('2026-12-10T20:00:00Z');
const min = (n: number) => n * 60_000;
const limits = { idleTimeoutMinutes: 30, absoluteSessionHours: 12 };

describe('session limits', () => {
  it('idle: expires only after the idle time plus the heartbeat grace', () => {
    expect(sessionExpiry({ authAt: NOW - min(60), lastActivityAt: NOW - min(30) }, limits, NOW)).toBeNull();
    expect(sessionExpiry({ authAt: NOW - min(60), lastActivityAt: NOW - min(30) - IDLE_SERVER_GRACE_MS + 1 }, limits, NOW)).toBeNull();
    expect(sessionExpiry({ authAt: NOW - min(60), lastActivityAt: NOW - min(30) - IDLE_SERVER_GRACE_MS - 1 }, limits, NOW)).toBe('idle');
  });

  it('absolute: hours since sign-in, even with recent activity', () => {
    expect(sessionExpiry({ authAt: NOW - 12 * 3_600_000 - 1, lastActivityAt: NOW }, limits, NOW)).toBe('absolute');
    expect(absoluteExpiresAt(NOW, limits)).toBe(NOW + 12 * 3_600_000);
    expect(absoluteExpiresAt(NOW, { ...limits, absoluteSessionHours: 0 })).toBeNull();
  });

  it('0 turns each limit off, and legacy tokens without times never expire', () => {
    const off = { idleTimeoutMinutes: 0, absoluteSessionHours: 0 };
    expect(sessionExpiry({ authAt: 1, lastActivityAt: 1 }, off, NOW)).toBeNull();
    expect(sessionExpiry({}, limits, NOW)).toBeNull();
    expect(sessionExpiry({ authAt: null, lastActivityAt: Number.NaN }, limits, NOW)).toBeNull();
  });

  it('browser stages: active, warning with seconds left, expired', () => {
    const l = { idleTimeoutMinutes: 30, idleWarningSeconds: 60 };
    expect(idleStage(min(28), l)).toEqual({ stage: 'active' });
    expect(idleStage(min(29) + 30_000, l)).toEqual({ stage: 'warning', secondsLeft: 30 });
    expect(idleStage(min(30), l)).toEqual({ stage: 'expired' });
    expect(idleStage(min(999), { idleTimeoutMinutes: 0, idleWarningSeconds: 60 })).toEqual({ stage: 'active' });
  });

  it('expired-session errors are recognized (not logged as errors) and have a login message', () => {
    expect(isSessionExpiredError(new SessionExpiredError('idle'))).toBe(true);
    expect(isSessionExpiredError({ message: 'SESSION_EXPIRED:absolute' })).toBe(true);
    expect(isSessionExpiredError(new Error('JWT invalid'))).toBe(false);
    expect(logoutReasonMessage('idle')).toMatch(/inactividad/);
    expect(logoutReasonMessage('absolute')).toMatch(/duración máxima/);
    expect(logoutReasonMessage('x')).toBeNull();
  });
});
