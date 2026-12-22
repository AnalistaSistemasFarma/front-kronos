import { EventEmitter } from 'node:events';
import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * Service Layer double with the behavior seen in its logs: the session id depends only on the
 * clock when the login starts, every node accepts any live id, and Logout closes the id for all.
 */
const sl = vi.hoisted(() => ({
  live: new Map<string, string>(),
  calls: [] as { method: string; path: string; id: string | null }[],
  loginStarts: [] as number[],
  /** Forces the next login ids (otherwise: clock reading, 16 ms steps). */
  nextIds: [] as string[],
  loginStatus: 200,
  loginDelayMs: 0,
}));

vi.mock('https', () => {
  class Agent {}
  const request = (
    opts: { path: string; method: string; headers?: Record<string, string> },
    cb: (res: EventEmitter & { statusCode: number; headers: Record<string, string> }) => void
  ) => {
    let sent = '';
    const req = new EventEmitter() as EventEmitter & { write: (b: string) => void; end: () => void; destroy: () => void };
    req.write = (b) => {
      sent += String(b);
    };
    req.destroy = () => undefined;
    req.end = () => {
      const path = opts.path.replace('/b1s/v1/', '');
      const id = /B1SESSION=([^;]+)/.exec(opts.headers?.Cookie ?? '')?.[1] ?? null;
      sl.calls.push({ method: opts.method, path, id });
      let status = 200;
      let body = '{}';
      let delay = 1;
      if (path === 'Login') {
        const now = Date.now();
        sl.loginStarts.push(now);
        const next = sl.nextIds.shift() ?? `clock-${Math.floor(now / 16)}`;
        status = sl.loginStatus;
        if (status === 200) sl.live.set(next, JSON.parse(sent).CompanyDB);
        body = JSON.stringify({ SessionId: next, SessionTimeout: 30 });
        delay = 5 + sl.loginDelayMs;
      } else if (!id || !sl.live.has(id)) {
        status = 401;
        body = '{"error":{"code":301,"message":{"value":"Invalid session or session already timeout."}}}';
      } else if (path === 'Logout') {
        sl.live.delete(id);
        status = 204;
      } else {
        body = JSON.stringify({ company: sl.live.get(id), value: [{ n: 1 }] });
      }
      setTimeout(() => {
        const res = Object.assign(new EventEmitter(), { statusCode: status, headers: { 'content-type': 'application/json' } });
        cb(res);
        res.emit('data', Buffer.from(body));
        res.emit('end');
      }, delay);
    };
    return req;
  };
  return { Agent, request, default: { Agent, request } };
});

import { sapDelete, sapGet, sapGetAll, sapLogin, sapLogout, sapPatch, sapPost } from '../serviceLayer';
import { __resetLoginGuardForTests, LOGIN_GAP_MS } from '../loginGuard';
import { __resetSapCallMetricsForTests, getSapLiveStats } from '../callMetrics';

const creds = (companyDB = 'DB_A') => ({ baseUrl: 'https://sl.test:50000', username: 'u', password: 'p', companyDB });
const count = (method: string, path: string) => sl.calls.filter((c) => c.method === method && c.path.startsWith(path)).length;
const openSessions = () => getSapLiveStats().reduce((a, s) => a + s.openSessions, 0);

beforeEach(() => {
  sl.live.clear();
  sl.calls.length = 0;
  sl.loginStarts.length = 0;
  sl.nextIds.length = 0;
  sl.loginStatus = 200;
  sl.loginDelayMs = 0;
  __resetLoginGuardForTests();
  __resetSapCallMetricsForTests();
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
});

describe('parallel requests', () => {
  it('get different sessions, so the logout of one does not cut the other', async () => {
    const request = async (reads: number) => {
      const s = await sapLogin(creds());
      try {
        for (let i = 0; i < reads; i++) await sapGet(s, `Drafts(${i})`);
        return s.sessionId;
      } finally {
        await sapLogout(s);
      }
    };
    const ids = await Promise.all([request(1), request(8), request(3), request(5)]);
    expect(new Set(ids).size).toBe(4);
    expect(count('POST', 'Login')).toBe(4); // no read needed a second login
    const gaps = sl.loginStarts.slice(1).map((t, i) => t - sl.loginStarts[i]);
    expect(Math.min(...gaps)).toBeGreaterThanOrEqual(LOGIN_GAP_MS - 20);
    expect(sl.live.size).toBe(0);
    expect(openSessions()).toBe(0);
  });

  it('never read the data of another company', async () => {
    const read = async (db: string) => {
      const s = await sapLogin(creds(db));
      const r = await sapGet<{ company: string }>(s, 'Orders');
      await sapLogout(s);
      return r.company;
    };
    expect(await Promise.all(['DB_A', 'DB_B', 'DB_C'].map(read))).toEqual(['DB_A', 'DB_B', 'DB_C']);
  });

  it('a slow login does not hold the next one', async () => {
    sl.loginDelayMs = 600;
    const t0 = Date.now();
    await Promise.all([sapLogin(creds()), sapLogin(creds())]);
    expect(Date.now() - t0).toBeLessThan(1000);
  });
});

describe('an id already held by a live session', () => {
  it('is discarded without closing it', async () => {
    sl.nextIds.push('same', 'same', 'other');
    const a = await sapLogin(creds());
    const b = await sapLogin(creds());
    expect([a.sessionId, b.sessionId]).toEqual(['same', 'other']);
    expect(count('POST', 'Logout')).toBe(0);
    await sapLogout(b);
    await expect(sapGet(a, 'Orders')).resolves.toBeTruthy();
    expect(openSessions()).toBe(1);
  });
});

describe('reads on a dead session', () => {
  it('repeat once with a new login and keep the open session count right', async () => {
    const s = await sapLogin(creds());
    const dead = s.sessionId;
    sl.live.delete(dead); // another process closed it
    await expect(sapGetAll(s, 'Invoices')).resolves.toEqual([{ n: 1 }]);
    expect(s.sessionId).not.toBe(dead);
    expect(count('POST', 'Login')).toBe(2);
    expect(openSessions()).toBe(1);
    await sapPost(s, 'Orders', {}); // later calls use the new session
    await sapLogout(s);
    expect(sl.live.size).toBe(0);
    expect(openSessions()).toBe(0);
  });

  it('that fail together share one login', async () => {
    const s = await sapLogin(creds());
    sl.live.clear();
    await Promise.all([1, 2, 3, 4].map((n) => sapGet(s, `Items(${n})`)));
    expect(count('POST', 'Login')).toBe(2);
  });

  it('report the 401 when the new login fails, without more attempts', async () => {
    const s = await sapLogin(creds());
    sl.live.clear();
    sl.loginStatus = 500;
    await expect(sapGet(s, 'Orders')).rejects.toMatchObject({ status: 401 });
    expect(count('POST', 'Login')).toBe(2);
    expect(count('GET', 'Orders')).toBe(1);
  });

  it('stop after one retry', async () => {
    const s = await sapLogin(creds());
    sl.live.clear();
    const read = sapGet(s, 'Orders');
    const timer = setInterval(() => sl.live.clear(), 0);
    await expect(read).rejects.toMatchObject({ status: 401 });
    clearInterval(timer);
    expect(count('GET', 'Orders')).toBe(2);
  });

  it('do not open a session after the logout', async () => {
    const s = await sapLogin(creds());
    await sapLogout(s);
    await expect(sapGet(s, 'Orders')).rejects.toMatchObject({ status: 401 });
    expect(count('POST', 'Login')).toBe(1);
  });

  it('leave nothing open when the logout arrives during the new login', async () => {
    const s = await sapLogin(creds());
    sl.live.clear();
    const read = sapGet(s, 'Orders').catch((e) => e);
    await vi.waitFor(() => expect(count('GET', 'Orders')).toBe(1));
    await new Promise((r) => setTimeout(r, 10)); // the 401 arrived; the new login waits for its turn
    await sapLogout(s);
    expect(await read).toMatchObject({ status: 401 });
    expect(sl.live.size).toBe(0);
    expect(openSessions()).toBe(0);
  });
});

describe('writes on a dead session', () => {
  it.each([
    ['POST', (s: never) => sapPost(s, 'Orders', {})],
    ['PATCH', (s: never) => sapPatch(s, 'Orders(1)', {})],
    ['DELETE', (s: never) => sapDelete(s, 'Orders(1)')],
  ])('%s is sent once and reports the 401', async (method, write) => {
    const s = await sapLogin(creds());
    sl.live.clear();
    await expect(write(s as never)).rejects.toMatchObject({ status: 401 });
    expect(count(method, 'Orders')).toBe(1);
    expect(count('POST', 'Login')).toBe(1);
  });
});
