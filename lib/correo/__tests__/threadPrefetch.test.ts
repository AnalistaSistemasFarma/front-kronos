import { describe, expect, it, vi } from 'vitest';
import { ThreadPrefetcher } from '../threadPrefetch';

const tick = () => new Promise((r) => setTimeout(r, 0));

function setup(options: { maxPerMinute?: number; now?: () => number } = {}) {
  const cached = new Set<string>();
  const release: Array<() => void> = [];
  const load = vi.fn((id: string) => new Promise<string>((resolve) => release.push(() => { cached.add(id); resolve(id); })));
  const prefetcher = new ThreadPrefetcher<string>({ load, isCached: (id) => cached.has(id), ...options });
  const next = async () => { release.shift()?.(); await tick(); };
  return { cached, load, prefetcher, next };
}
const asked = (load: ReturnType<typeof setup>['load']) => load.mock.calls.map(([id]) => id);

describe('Mail · thread prefetch', () => {
  it('one request at a time, without repeats or cached threads', async () => {
    const { cached, load, prefetcher, next } = setup();
    cached.add('B');
    prefetcher.request(['A', 'B', 'C', 'A']);
    expect(asked(load)).toEqual(['A']);
    await next();
    expect(asked(load)).toEqual(['A', 'C']);
    await next();
    expect(load).toHaveBeenCalledTimes(2);
  });

  it('the row under the pointer goes first and the queue is short', async () => {
    const { load, prefetcher, next } = setup();
    prefetcher.request(['A', 'B', 'C', 'D']);
    prefetcher.request(['Z'], true);
    for (let i = 0; i < 6; i++) await next();
    expect(asked(load)).toEqual(['A', 'Z', 'B', 'C']);
  });

  it('opening a thread drops the queue and can join the request in flight', async () => {
    const { load, prefetcher, next } = setup();
    prefetcher.request(['A', 'B']);
    const joined = prefetcher.inFlight('A');
    expect(prefetcher.inFlight('B')).toBeNull();
    prefetcher.cancel();
    await next();
    await expect(joined).resolves.toBe('A');
    expect(asked(load)).toEqual(['A']);
    expect(prefetcher.inFlight('A')).toBeNull();
  });

  it('a failure is silent and does not stop the rest', async () => {
    const load = vi.fn(async (id: string) => { if (id === 'A') throw new Error('429'); return id; });
    const prefetcher = new ThreadPrefetcher<string>({ load, isCached: () => false });
    prefetcher.request(['A', 'B']);
    await expect(prefetcher.inFlight('A')).resolves.toBeNull();
    await tick();
    expect(load).toHaveBeenCalledTimes(2);
  });

  it('cap per minute: it cannot flood Microsoft', async () => {
    let now = 0;
    const load = vi.fn(async (id: string) => id);
    const prefetcher = new ThreadPrefetcher<string>({ load, isCached: () => false, maxPerMinute: 4, now: () => now });
    for (let i = 0; i < 20; i++) { prefetcher.request([`T${i}`]); await tick(); }
    expect(load).toHaveBeenCalledTimes(4);
    now = 61_000;
    prefetcher.request(['LATER']);
    expect(load).toHaveBeenCalledTimes(5);
  });
});
