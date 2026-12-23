import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  KEEPALIVE_MS,
  MICROPHONE_LOSS_LIMIT_MS,
  createMeetingRecorderSession,
  isPendingAlive,
  pendingKey,
  readPending,
  type AudioGraph,
  type AudioSourceKind,
} from '../recorder-session';
import { MAX_RECORDING_MS } from '../rules';

/** App-level meeting recorder: navigation, gaps, microphone loss, silence. Browser faked, real rules. */

class FakeTrack extends EventTarget {
  readyState = 'live';
  muted = false;
  enabled = true;
  constructor(public label: string) {
    super();
  }
  stop() {
    this.readyState = 'ended';
  }
  fail(type: 'ended' | 'mute') {
    if (type === 'ended') this.readyState = 'ended';
    else this.muted = true;
    this.dispatchEvent(new Event(type));
  }
}
const streamOf = (track: FakeTrack) => ({ getTracks: () => [track], getAudioTracks: () => [track] }) as unknown as MediaStream;

class FakeRecorder {
  state = 'inactive';
  ondataavailable: ((e: { data: Blob }) => void) | null = null;
  onstop: (() => void) | null = null;
  onerror: (() => void) | null = null;
  mute = false;
  private timer: ReturnType<typeof setInterval> | null = null;
  start(ms: number) {
    this.state = 'recording';
    this.timer = setInterval(() => this.state === 'recording' && !this.mute && this.emit(), ms);
  }
  emit() {
    this.ondataavailable?.({ data: new Blob(['audio']) });
  }
  pause() {
    this.state = 'paused';
  }
  resume() {
    this.state = 'recording';
  }
  stop() {
    this.state = 'inactive';
    if (this.timer) clearInterval(this.timer);
    queueMicrotask(() => {
      this.emit();
      this.onstop?.();
    });
  }
}

function harness() {
  const calls: { method: string; path: string; body: unknown }[] = [];
  const world = {
    offline: false,
    chunkStatus: 200,
    microphones: [] as FakeTrack[],
    nextMicrophone: (() => new FakeTrack('Headset')) as () => FakeTrack,
    meeting: null as FakeTrack | null,
    recorders: [] as FakeRecorder[],
    engine: { frozen: false, time: 0, at: Date.now() },
    peaks: { microphone: 0.2, meeting: 0.2 } as Record<AudioSourceKind, number>,
    sources: {} as Record<AudioSourceKind, MediaStream | null>,
    holds: 0,
    store: new Map<string, string>(),
    openedWith: [] as (string | null)[],
  };
  const engineNow = () => {
    const now = Date.now();
    if (!world.engine.frozen) world.engine.time += (now - world.engine.at) / 1000;
    world.engine.at = now;
    return world.engine.time;
  };
  const storage = {
    getItem: (k: string) => world.store.get(k) ?? null,
    setItem: (k: string, v: string) => void world.store.set(k, v),
    removeItem: (k: string) => void world.store.delete(k),
  } as unknown as Storage;
  const makeSession = () =>
    createMeetingRecorderSession({
      fetch: async (path, init = {}) => {
        if (world.offline) throw new TypeError('network');
        const method = init.method ?? 'GET';
        calls.push({ method, path, body: typeof init.body === 'string' ? JSON.parse(init.body) : null });
        if (path === '/api/meeting-recordings') return Response.json({ recording: { id: 9, title: 'Committee' } }, { status: 201 });
        if (path.includes('/chunks')) return Response.json(world.chunkStatus === 200 ? { ok: true } : { error: 'closed' }, { status: world.chunkStatus });
        if (path.endsWith('/resume')) return Response.json({ recording: { startedAt: new Date(Date.now() - 1_891_000).toISOString() }, segment: 1, recordedMs: 1_590_000 });
        return Response.json({ recording: { id: 9 } });
      },
      isSupported: () => true,
      mimeType: () => 'audio/webm',
      openMicrophone: async (deviceId) => {
        world.openedWith.push(deviceId);
        const track = world.nextMicrophone();
        world.microphones.push(track);
        return streamOf(track);
      },
      openMeetingAudio: async () => streamOf((world.meeting = new FakeTrack('Tab'))),
      createGraph: () =>
        ({
          stream: {} as MediaStream,
          now: engineNow,
          ready: async () => !world.engine.frozen,
          resume: () => undefined,
          setSource: (kind: AudioSourceKind, stream: MediaStream | null) => void (world.sources[kind] = stream),
          peak: (kind: AudioSourceKind) => world.peaks[kind],
          level: () => 0.5,
          close: () => undefined,
        }) satisfies AudioGraph,
      createRecorder: () => {
        const r = new FakeRecorder();
        world.recorders.push(r);
        return r as unknown as MediaRecorder;
      },
      createTicker: (ms, tick) => {
        const id = setInterval(tick, ms);
        return () => clearInterval(id);
      },
      setTimeout: (fn, ms) => setTimeout(fn, ms),
      now: () => Date.now(),
      storage: () => storage,
      holdSession: () => {
        world.holds += 1;
        return () => void (world.holds -= 1);
      },
    });
  const session = makeSession();
  const begin = (extra: Partial<Parameters<typeof session.start>[0]> = {}) =>
    session.start({ conversationId: 5, title: 'Committee', includeMeetingAudio: false, returnHref: '/process/chat?agent=x', ...extra });
  const chunks = () => calls.filter((c) => c.path.includes('/chunks')).map((c) => /segment=(\d+)&seq=(\d+)/.exec(c.path)!.slice(1).map(Number));
  const finished = () => calls.filter((c) => c.path.endsWith('/finish'));
  const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms);
  const seconds = () => Math.round(session.elapsedMs() / 1000);
  return { session, makeSession, world, calls, begin, chunks, finished, pass, seconds, storage };
}

beforeEach(() => vi.useFakeTimers({ now: new Date('2026-12-23T19:30:00Z') }));
afterEach(() => vi.useRealTimers());

describe('navigation', () => {
  it('leaving the conversation (panel unmounted) does not stop it: chunks keep going up with no gap', async () => {
    const h = harness();
    const unmount = h.session.attachInline(5);
    await h.begin();
    expect(h.session.getSnapshot()).toMatchObject({ status: 'recording', conversationId: 5, recordingId: 9, inlineVisible: true });
    await h.pass(65_000);
    unmount();
    const unsubscribe = h.session.subscribe(() => undefined);
    unsubscribe();
    expect(h.session.getSnapshot()).toMatchObject({ status: 'recording', inlineVisible: false });
    await h.pass(120_000);
    expect(h.chunks()).toEqual([[0, 0], [0, 1], [0, 2], [0, 3], [0, 4], [0, 5]]);
    expect(h.seconds()).toBe(185);
    expect(h.world.holds).toBe(1);
    expect(h.finished()).toHaveLength(0);
  });

  it('another conversation on screen: the recording stays in its own one and a second is refused', async () => {
    const h = harness();
    h.session.attachInline(5)();
    await h.begin();
    h.session.attachInline(77);
    expect(h.session.getSnapshot()).toMatchObject({ conversationId: 5, inlineVisible: false });
    const answer = await h.session.start({ conversationId: 77, title: 'Other', includeMeetingAudio: false, returnHref: null });
    expect(answer).toContain('Ya hay una grabación en curso en otra conversación: Committee');
    expect(h.calls.filter((c) => c.path === '/api/meeting-recordings')).toHaveLength(1);
    await h.pass(2_000);
    const stopping = h.session.stop();
    await h.pass(1_000);
    await stopping;
    expect(h.finished()).toEqual([{ method: 'POST', path: '/api/meeting-recordings/9/finish', body: { durationMs: 2_000 } }]);
    expect(h.session.getSnapshot().status).toBe('idle');
    expect(h.world.holds).toBe(0);
    expect(h.world.microphones[0].readyState).toBe('ended');
    expect(readPending(h.storage, 5)).toBeNull();
  });
});

describe('clock', () => {
  it('pauses are not counted and the server is told that the recording is alive', async () => {
    const h = harness();
    await h.begin();
    await h.pass(20_000);
    h.session.pause();
    await h.pass(KEEPALIVE_MS * 5);
    expect(h.calls.filter((c) => c.path.endsWith('/keepalive')).length).toBeGreaterThanOrEqual(4);
    h.session.resume();
    await h.pass(10_000);
    expect(h.seconds()).toBe(30);
  });

  it('resuming after a reload excludes the time the page was closed', async () => {
    const h = harness();
    await h.begin();
    await h.pass(65_000);
    h.session.onPageHide();
    const pending = readPending(h.storage, 5)!;
    expect(pending).toMatchObject({ id: 9, recordedMs: 60_000, aliveAt: 0 });
    expect(isPendingAlive(pending, Date.now())).toBe(false);

    await h.pass(224_000);
    const reloaded = h.makeSession();
    await reloaded.resumePending(pending, null);
    await h.pass(30_000);
    expect(Math.round(reloaded.elapsedMs() / 1000)).toBe(90);
    // New segment, so the server appends it after the first one.
    expect(h.chunks().at(-1)).toEqual([1, 0]);
  });

  it('without the local record it uses what the server received, not the wall clock', async () => {
    const h = harness();
    await h.session.resumePending({ id: 9, conversationId: 5, title: 'Committee', savedAt: 0 }, null);
    expect(h.seconds()).toBe(1590);
  });

  it('a recording alive in another tab is not offered as interrupted', async () => {
    const h = harness();
    await h.begin();
    await h.pass(60_000);
    expect(isPendingAlive(readPending(h.storage, 5)!, Date.now())).toBe(true);
    expect(isPendingAlive(readPending(h.storage, 5)!, Date.now() + 60_000)).toBe(false);
  });

  it('stops by itself at 3 hours', async () => {
    const h = harness();
    await h.begin();
    await h.pass(MAX_RECORDING_MS + 5_000);
    expect(h.finished()).toHaveLength(1);
    expect(h.session.getSnapshot()).toMatchObject({ status: 'idle', notice: expect.stringContaining('3 horas') });
  });
});

describe('interruptions', () => {
  it.each(['ended', 'mute'] as const)('microphone %s: warns at once, continues in a new segment and does not count the gap', async (type) => {
    const h = harness();
    await h.begin();
    await h.pass(40_000);
    h.world.nextMicrophone = () => {
      throw Object.assign(new Error(), { name: 'NotFoundError' });
    };
    h.world.microphones[0].fail(type);
    expect(h.session.getSnapshot()).toMatchObject({ status: 'interrupted', microphoneLost: true });
    await h.pass(20_000);
    expect(h.seconds()).toBe(40);
    // The last piece before the loss was not thrown away.
    expect(h.chunks()).toEqual([[0, 0], [0, 1]]);

    h.world.nextMicrophone = () => new FakeTrack('Laptop');
    await h.pass(4_000);
    expect(h.session.getSnapshot()).toMatchObject({ status: 'recording', microphoneLost: false, microphoneLabel: 'Laptop', notice: expect.stringContaining('no quedó grabado') });
    const before = h.seconds();
    expect(before).toBeLessThan(45);
    await h.pass(30_000);
    expect(h.seconds()).toBe(before + 30);
    expect(h.chunks().at(-1)).toEqual([1, 0]);
  });

  it('a microphone that never comes back ends it with what was recorded', async () => {
    const h = harness();
    await h.begin();
    await h.pass(40_000);
    h.world.nextMicrophone = () => {
      throw new Error('gone');
    };
    h.world.microphones[0].fail('ended');
    await h.pass(MICROPHONE_LOSS_LIMIT_MS + 5_000);
    expect(h.finished()[0].body).toEqual({ durationMs: 40_000 });
    expect(h.session.getSnapshot()).toMatchObject({ status: 'idle', conversationId: 5, notice: expect.stringContaining('micrófono') });
  });

  it('with meeting audio the segment goes on while the microphone is plugged back in', async () => {
    const h = harness();
    await h.begin({ includeMeetingAudio: true });
    await h.pass(10_000);
    let broken = true;
    h.world.nextMicrophone = () => {
      if (broken) throw new Error('gone');
      return new FakeTrack('Laptop');
    };
    h.world.microphones[0].fail('ended');
    await h.pass(10_000);
    expect(h.session.getSnapshot()).toMatchObject({ status: 'recording', microphoneLost: true });
    broken = false;
    await h.pass(4_000);
    expect(h.session.getSnapshot()).toMatchObject({ status: 'recording', microphoneLost: false });
    expect(h.world.recorders).toHaveLength(1);
    expect(h.seconds()).toBe(24);
  });

  it('a recorder that stops producing chunks is replaced; its dead time is not counted', async () => {
    const h = harness();
    await h.begin();
    await h.pass(60_000);
    h.world.recorders[0].mute = true;
    await h.pass(52_000);
    expect(h.world.recorders).toHaveLength(2);
    expect(h.seconds()).toBeLessThanOrEqual(63);
    await h.pass(30_000);
    expect(h.chunks().at(-1)).toEqual([1, 0]);
  });

  it('recorder error: new segment', async () => {
    const h = harness();
    await h.begin();
    await h.pass(5_000);
    h.world.recorders[0].onerror?.();
    await h.pass(1_000);
    expect(h.world.recorders).toHaveLength(2);
    expect(h.session.getSnapshot().status).toBe('recording');
  });

  it('a suspended audio engine is detected in seconds and its time is not counted', async () => {
    const h = harness();
    await h.begin();
    await h.pass(10_000);
    h.session.elapsedMs();
    h.world.engine.frozen = true;
    await h.pass(20_000);
    expect(h.session.getSnapshot().status).toBe('interrupted');
    expect(h.seconds()).toBe(10);
    h.session.elapsedMs();
    h.world.engine.at = Date.now();
    h.world.engine.frozen = false;
    await h.pass(10_000);
    expect(h.session.getSnapshot().status).toBe('recording');
    expect(h.seconds()).toBeLessThanOrEqual(20);
  });
});

describe('recordings without sound', () => {
  it('warns 10 s after the start, clears with sound, and warns again only after 30 s', async () => {
    const h = harness();
    h.world.peaks = { microphone: 0, meeting: 0.3 };
    await h.begin({ includeMeetingAudio: true });
    await h.pass(8_000);
    expect(h.session.getSnapshot().silent).toEqual({ microphone: false, meeting: false });
    await h.pass(4_000);
    expect(h.session.getSnapshot().silent).toEqual({ microphone: true, meeting: false });
    h.world.peaks = { microphone: 0.1, meeting: 0 };
    await h.pass(2_000);
    expect(h.session.getSnapshot().silent.microphone).toBe(false);
    await h.pass(20_000);
    expect(h.session.getSnapshot().silent.meeting).toBe(false);
    await h.pass(12_000);
    expect(h.session.getSnapshot().silent).toEqual({ microphone: false, meeting: true });
  });

  it('changing the microphone keeps the same segment and the clock', async () => {
    const h = harness();
    h.world.peaks = { microphone: 0, meeting: 0 };
    await h.begin();
    await h.pass(15_000);
    h.world.nextMicrophone = () => new FakeTrack('USB');
    await expect(h.session.changeMicrophone('usb-1')).resolves.toBeNull();
    expect(h.world.openedWith.at(-1)).toBe('usb-1');
    expect(h.session.getSnapshot()).toMatchObject({ status: 'recording', microphoneLabel: 'USB', silent: { microphone: false } });
    expect(h.world.microphones[0].readyState).toBe('ended');
    expect(h.world.recorders).toHaveLength(1);
    expect(h.seconds()).toBe(15);

    h.world.nextMicrophone = () => {
      throw Object.assign(new Error(), { name: 'NotReadableError' });
    };
    await expect(h.session.changeMicrophone('busy')).resolves.toContain('sigue con el anterior');
    expect(h.session.getSnapshot()).toMatchObject({ status: 'recording', microphoneLabel: 'USB' });
  });

  it('says it at the end when nothing was heard', async () => {
    const h = harness();
    h.world.peaks = { microphone: 0.0005, meeting: 0 };
    await h.begin();
    await h.pass(60_000);
    void h.session.stop();
    await h.pass(1_000);
    expect(h.session.getSnapshot().notice).toContain('No se captó ningún sonido');
  });
});

describe('uploads and endings', () => {
  it('offline: keeps recording, keeps the audio and sends it in order when the network is back', async () => {
    const h = harness();
    await h.begin();
    await h.pass(31_000);
    h.world.offline = true;
    await h.pass(90_000);
    expect(h.session.getSnapshot()).toMatchObject({ status: 'recording', queued: 3, offline: expect.any(String) });
    h.world.offline = false;
    h.session.onOnline();
    await h.pass(1_000);
    expect(h.session.getSnapshot()).toMatchObject({ queued: 0, offline: null });
    expect(h.chunks()).toEqual([[0, 0], [0, 1], [0, 2], [0, 3]]);
  });

  it('if the server takes no more audio it ends and says so, instead of recording to nowhere', async () => {
    const h = harness();
    await h.begin();
    h.world.chunkStatus = 409;
    await h.pass(32_000);
    expect(h.session.getSnapshot()).toMatchObject({ status: 'idle', error: 'closed' });
  });

  it('signing out uploads the last piece and finishes it', async () => {
    const h = harness();
    await h.begin();
    await h.pass(35_000);
    const done = h.session.finishForLogout();
    await h.pass(1_000);
    await done;
    expect(h.chunks()).toEqual([[0, 0], [0, 1]]);
    expect(h.finished()).toHaveLength(1);
    expect(h.session.shouldWarnBeforeUnload()).toBe(false);
  });

  it('signing out offline does not block and leaves it to be finished later', async () => {
    const h = harness();
    await h.begin();
    await h.pass(35_000);
    h.world.offline = true;
    let done = false;
    void h.session.finishForLogout().then(() => (done = true));
    await h.pass(9_000);
    expect(done).toBe(true);
    expect(h.session.shouldWarnBeforeUnload()).toBe(false);
    expect(h.world.store.has(pendingKey(5))).toBe(true);
  });

  it('discard deletes it, uploads nothing more and releases everything', async () => {
    const h = harness();
    await h.begin();
    await h.pass(10_000);
    void h.session.discard();
    await h.pass(1_000);
    expect(h.calls.at(-1)).toMatchObject({ method: 'DELETE', path: '/api/meeting-recordings/9' });
    expect(h.chunks()).toEqual([]);
    expect(h.session.getSnapshot()).toMatchObject({ status: 'idle', conversationId: null });
    expect(h.world.holds).toBe(0);
  });

  it('discarding while the microphone permission is pending never creates a recording', async () => {
    const h = harness();
    const starting = h.begin();
    void h.session.discard();
    await starting;
    expect(h.calls).toEqual([]);
    expect(h.world.microphones[0].readyState).toBe('ended');
  });
});
