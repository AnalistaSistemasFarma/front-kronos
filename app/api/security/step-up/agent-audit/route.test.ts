import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const mocks = vi.hoisted(() => ({
  user: { id: 'u-1', email: 'auditor@example.com' } as { id: string; email: string } | null,
  canAudit: true,
  pinHash: null as string | null,
  state: { status: 'required', userId: 'u-1', authAt: 10 } as Record<string, unknown>,
  lock: null as number | null,
  failures: 0,
  logs: [] as string[],
  dbDown: false,
}));

vi.mock('../../../auth/[...nextauth]/route', () => ({ authOptions: {} }));
vi.mock('../../../../../lib/prisma', () => ({ prisma: {} }));
vi.mock('../../../../../lib/chat/http', async (orig) => ({
  ...(await orig<typeof import('../../../../../lib/chat/http')>()),
  resolveSessionUser: async () => mocks.user,
}));
vi.mock('../../../../../lib/chat/audit-access', () => ({ canAuditAgents: async () => mocks.canAudit }));
vi.mock('../../../../../lib/agent-audit/pin-hash', async (orig) => ({
  ...(await orig<typeof import('../../../../../lib/agent-audit/pin-hash')>()),
  readPinHash: () => mocks.pinHash,
}));
vi.mock('../../../../../lib/agent-audit/step-up', async (orig) => ({
  ...(await orig<typeof import('../../../../../lib/agent-audit/step-up')>()),
  getAgentAuditStepUpState: async () => mocks.state,
}));
vi.mock('../../../../../lib/agent-audit/pin-attempts', async (orig) => {
  const real = await orig<typeof import('../../../../../lib/agent-audit/pin-attempts')>();
  const guard = () => {
    if (mocks.dbDown) throw new Error('db down');
  };
  return {
    ...real,
    activePinLock: async () => (guard(), mocks.lock),
    recordPinFailure: async () => {
      guard();
      mocks.failures += 1;
      if (mocks.failures >= real.PIN_MAX_FAILURES) {
        mocks.lock = real.PIN_LOCK_MINUTES;
        return { locked: true, remaining: 0, lockMinutes: real.PIN_LOCK_MINUTES };
      }
      return { locked: false, remaining: real.PIN_MAX_FAILURES - mocks.failures, lockMinutes: null };
    },
    clearPinFailures: async () => {
      guard();
      mocks.failures = 0;
    },
    logPinAttempt: async (input: { action: string }) => {
      guard();
      mocks.logs.push(input.action);
    },
  };
});

import { hashPin } from '../../../../../scripts/agent-audit/set-pin.mjs';
import { AGENT_AUDIT_STEP_UP_COOKIE } from '../../../../../lib/agent-audit/step-up-token';
import { DELETE, POST } from './route';

const PIN = '739164';
const HASH = hashPin(PIN);

function post(pin: unknown) {
  return POST(
    new NextRequest('http://localhost/api/security/step-up/agent-audit', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-forwarded-for': '10.0.0.7' },
      body: JSON.stringify({ pin }),
    })
  );
}

beforeEach(() => {
  process.env.NEXTAUTH_SECRET = 'route-test-secret';
  Object.assign(mocks, {
    user: { id: 'u-1', email: 'auditor@example.com' },
    canAudit: true,
    pinHash: HASH,
    state: { status: 'required', userId: 'u-1', authAt: 10 },
    lock: null,
    failures: 0,
    logs: [],
    dbDown: false,
  });
});

describe('POST /api/security/step-up/agent-audit', () => {
  it('needs a session', async () => {
    mocks.user = null;
    expect((await post(PIN)).status).toBe(401);
  });

  it('keeps the module permission: without it, 403 and no PIN check', async () => {
    mocks.canAudit = false;
    expect((await post(PIN)).status).toBe(403);
    expect(mocks.logs).toEqual([]);
  });

  it('is locked for everyone while the PIN is not configured', async () => {
    mocks.pinHash = null;
    const res = await post(PIN);
    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({ code: 'AGENT_AUDIT_PIN_NOT_CONFIGURED', error: 'PIN de auditoría no configurado' });
  });

  it('unlocks with the right PIN: httpOnly strict cookie for 15 minutes, attempt logged', async () => {
    const res = await post(PIN);
    expect(res.status).toBe(200);
    const cookie = res.cookies.get(AGENT_AUDIT_STEP_UP_COOKIE);
    expect(cookie?.value).toBeTruthy();
    expect(cookie?.httpOnly).toBe(true);
    expect(cookie?.sameSite).toBe('strict');
    expect(cookie?.maxAge).toBe(900);
    expect(mocks.logs).toEqual(['AGENT_AUDIT_PIN_OK']);
    expect(JSON.stringify(await res.json())).not.toContain(PIN);
  });

  it('counts wrong PINs, locks at the 5th for 15 minutes and logs every attempt', async () => {
    for (let i = 1; i <= 4; i += 1) {
      const res = await post('000999');
      expect(res.status).toBe(401);
      expect((await res.json()).remaining).toBe(5 - i);
    }
    const fifth = await post('000999');
    expect(fifth.status).toBe(429);
    expect((await fifth.json()).lockMinutes).toBe(15);
    // While locked, even the right PIN is refused.
    const locked = await post(PIN);
    expect(locked.status).toBe(429);
    expect(locked.cookies.get(AGENT_AUDIT_STEP_UP_COOKIE)).toBeUndefined();
    expect(mocks.logs).toEqual([
      'AGENT_AUDIT_PIN_FAILED',
      'AGENT_AUDIT_PIN_FAILED',
      'AGENT_AUDIT_PIN_FAILED',
      'AGENT_AUDIT_PIN_FAILED',
      'AGENT_AUDIT_PIN_FAILED',
      'AGENT_AUDIT_PIN_LOCKED',
      'AGENT_AUDIT_PIN_REFUSED_LOCKED',
    ]);
  });

  it('fails closed when the attempt store is down', async () => {
    mocks.dbDown = true;
    const res = await post(PIN);
    expect(res.status).toBe(503);
    expect(res.cookies.get(AGENT_AUDIT_STEP_UP_COOKIE)).toBeUndefined();
  });

  it('refuses when the JWT and the database disagree on the user', async () => {
    mocks.state = { status: 'required', userId: 'u-other', authAt: 10 };
    expect((await post(PIN)).status).toBe(401);
  });

  it('rejects an empty PIN', async () => {
    expect((await post('')).status).toBe(400);
    expect(mocks.logs).toEqual([]);
  });
});

describe('DELETE /api/security/step-up/agent-audit', () => {
  it('clears the unlock cookie', async () => {
    const res = await DELETE();
    expect(res.status).toBe(200);
    expect(res.cookies.get(AGENT_AUDIT_STEP_UP_COOKIE)?.maxAge).toBe(0);
  });
});
