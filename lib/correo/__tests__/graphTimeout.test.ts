import { describe, expect, it, vi } from 'vitest';
import { GraphMailProvider, mailboxForSession } from '../graph';

const MB = mailboxForSession('laura@gsslatam.com');
const ok = (body: unknown = {}) => new Response(JSON.stringify(body), { status: 200 });
/** Never answers: it only ends when the caller aborts. */
const stuck = (init?: RequestInit) => new Promise<Response>((_, reject) => init?.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError'))));
const provider = (fetchFn: typeof fetch) => new GraphMailProvider(MB, async () => 'token', fetchFn, { getTimeoutsMs: [15, 30] });

describe('Mail · bounded wait on Microsoft Graph', () => {
  it('a GET without response is retried once and works', async () => {
    let calls = 0;
    const fetchFn = vi.fn(async (_url: unknown, init?: RequestInit) => (++calls === 1 ? stuck(init) : ok({ unreadItemCount: 4 })));
    await expect(provider(fetchFn as typeof fetch).noLeidosBandeja()).resolves.toBe(4);
    expect(fetchFn).toHaveBeenCalledTimes(2);
  });

  it('two attempts without response: clear error, and the mailbox slots are released', async () => {
    const fetchFn = vi.fn(async (_url: unknown, init?: RequestInit) => stuck(init));
    const p = provider(fetchFn as typeof fetch);
    for (let i = 0; i < 4; i++) await expect(p.noLeidosBandeja()).rejects.toMatchObject({ status: 504 });
    expect(fetchFn).toHaveBeenCalledTimes(8);
  });

  it('writes are never cut or repeated by the timeout', async () => {
    const fetchFn = vi.fn(async (_url: unknown, init?: RequestInit) => {
      expect(init?.signal).toBeUndefined();
      await new Promise((r) => setTimeout(r, 40));
      return new Response(null, { status: 202 });
    });
    await provider(fetchFn as typeof fetch).enviarNuevo({ para: ['a@x.com'], cc: [], cco: [], asunto: 's', html: '<p>x</p>', adjuntos: [] } as never); // english-check-ignore: legacy mail API field
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });

  it('a network error is not repeated', async () => {
    const fetchFn = vi.fn(async () => { throw new TypeError('fetch failed'); });
    await expect(provider(fetchFn as unknown as typeof fetch).noLeidosBandeja()).rejects.toThrow('fetch failed');
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });
});
