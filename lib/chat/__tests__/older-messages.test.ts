import { afterEach, describe, expect, it, vi } from 'vitest';
import { chatGetJson } from '../client';
import { loadOlderPage } from '../older-messages';

interface Page {
  messages: number[];
  nextCursor: number | null;
}

/** Same state as the hook: messages, cursor, flags and the number of the open thread. */
function openThread() {
  const state = { messages: [30, 31], cursor: 30 as number | null, loading: false, failed: false, thread: 1 };
  const load = (request: () => Promise<Page | null>) => {
    const thread = state.thread;
    return loadOlderPage<Page>({
      request,
      isCurrent: () => state.thread === thread,
      onPage: (page) => {
        state.messages = [...page.messages, ...state.messages];
        state.cursor = page.nextCursor;
      },
      setLoading: (loading) => { state.loading = loading; },
      setFailed: (failed) => { state.failed = failed; },
    });
  };
  /** What the hook does when the person opens another thread. */
  const change = () => {
    Object.assign(state, { messages: [90], cursor: 90, loading: false, failed: false, thread: state.thread + 1 });
  };
  return { state, load, change };
}

const failedState = { messages: [30, 31], cursor: 30, loading: false, failed: true, thread: 1 };
const nextThreadState = { messages: [90], cursor: 90, loading: false, failed: false, thread: 2 };

afterEach(() => vi.unstubAllGlobals());

describe('loadOlderPage', () => {
  it('handles a network failure and keeps the cursor and the messages', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')));
    const { state, load } = openThread();
    await expect(load(() => chatGetJson<Page>('/older'))).resolves.toBeUndefined();
    expect(state).toEqual(failedState);
  });

  it('treats a response that is not 2xx (null) as a failure', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('{}', { status: 502 })));
    const { state, load } = openThread();
    await load(() => chatGetJson<Page>('/older'));
    expect(state).toEqual(failedState);
  });

  it('clears the failure on retry and adds the page', async () => {
    const { state, load } = openThread();
    await load(async () => null);
    expect(state.failed).toBe(true);

    let resolve!: (page: Page) => void;
    const retry = load(() => new Promise((done) => { resolve = done; }));
    expect(state).toMatchObject({ loading: true, failed: false, cursor: 30 });
    resolve({ messages: [28, 29], nextCursor: 28 });
    await retry;
    expect(state).toEqual({ messages: [28, 29, 30, 31], cursor: 28, loading: false, failed: false, thread: 1 });
  });

  it.each([
    ['a page', async () => ({ messages: [28], nextCursor: 28 })],
    ['a null response', async () => null],
    ['a network failure', async () => { throw new TypeError('Failed to fetch'); }],
  ])('ignores %s when the thread changed during the request', async (_name, outcome) => {
    const { state, load, change } = openThread();
    const pending = load(outcome);
    change();
    await pending;
    expect(state).toEqual(nextThreadState);
  });

  it('does not touch the load of the new thread when the old one ends', async () => {
    const { state, load, change } = openThread();
    let resolveOld!: (page: null) => void;
    const old = load(() => new Promise((done) => { resolveOld = done; }));
    change();
    void load(() => new Promise(() => {}));
    resolveOld(null);
    await old;
    expect(state).toEqual({ ...nextThreadState, loading: true });
  });

  it('still throws errors that are not network failures', async () => {
    const { state, load } = openThread();
    await expect(load(async () => { throw new SyntaxError('Unexpected token'); })).rejects.toThrow(SyntaxError);
    expect(state).toEqual(failedState);
  });

  it('still throws a TypeError raised while applying the page', async () => {
    const { state, load } = openThread();
    await expect(load(async () => ({ nextCursor: 1 }) as unknown as Page)).rejects.toThrow(TypeError);
    expect(state).toEqual(failedState);
  });
});
