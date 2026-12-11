import { describe, expect, it } from 'vitest';
import { checkWorkerAuth } from '../worker-auth';

const TOKEN = 't'.repeat(40);
const h = (init: Record<string, string>) => new Headers(init);

describe('checkWorkerAuth', () => {
  it('is off (503) without a configured token', () => {
    expect(checkWorkerAuth(h({ authorization: `Bearer ${TOKEN}` }), {})).toMatchObject({ ok: false, status: 503 });
    expect(checkWorkerAuth(h({ authorization: 'Bearer short' }), { MEETING_TRANSCRIBER_TOKEN: 'short' })).toMatchObject({ ok: false, status: 503 });
  });

  it('rejects a missing or wrong token (401)', () => {
    const env = { MEETING_TRANSCRIBER_TOKEN: TOKEN };
    expect(checkWorkerAuth(h({}), env)).toMatchObject({ ok: false, status: 401 });
    expect(checkWorkerAuth(h({ authorization: `Bearer ${TOKEN}x` }), env)).toMatchObject({ ok: false, status: 401 });
    expect(checkWorkerAuth(h({ authorization: `Basic ${TOKEN}` }), env)).toMatchObject({ ok: false, status: 401 });
  });

  it('accepts the token and sanitizes the worker id', () => {
    const env = { MEETING_TRANSCRIBER_TOKEN: TOKEN };
    expect(checkWorkerAuth(h({ authorization: `Bearer ${TOKEN}`, 'x-worker-id': 'horus-m4' }), env)).toEqual({ ok: true, workerId: 'horus-m4' });
    expect(checkWorkerAuth(h({ authorization: `Bearer ${TOKEN}`, 'x-worker-id': 'bad id; rm' }), env)).toEqual({ ok: true, workerId: 'worker' });
  });
});
