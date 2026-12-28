/**
 * Meeting recording session, owned by the app — not by a chat component (2026-12-23).
 *
 * Until then the recorder lived inside the open conversation, so switching conversation or section
 * unmounted it and stopped the recording. This controller keeps recording for the whole page lifetime;
 * components only observe and control it. Only three things end a recording: the person (Detener,
 * Descartar, sign out), the 3-hour limit, or a microphone that could not be recovered.
 *
 * CLOCK: the elapsed time is the time of the AUDIO engine (AudioContext clock), not of page timers. It
 * is exact in a hidden tab, where timers are throttled, and it stops by itself when no audio is being
 * captured (sleeping computer, suspended engine), so a gap is never counted.
 *
 * RESILIENCE:
 *   - A chunk is uploaded every CHUNK_INTERVAL_MS; failed uploads stay in a queue and are retried.
 *   - Lost microphone, recorder error, stalled engine or no chunks: visible warning at once, the current
 *     segment is closed and a NEW segment starts as soon as the microphone answers.
 *   - Id, title and recorded time are kept in localStorage: after a reload the conversation offers to
 *     continue or to finish.
 *   - Microphone and meeting audio are measured separately: a source without signal is reported.
 *
 * Browser APIs are injected (`MeetingRecorderDeps`) so the rules are unit-tested in Node;
 * recorder-browser.ts wires the real ones.
 */
import { CHUNK_INTERVAL_MS, MAX_RECORDING_MS, MAX_SEGMENTS } from './rules';
import { brandText } from '../brand/config';

export type MeetingRecorderStatus = 'idle' | 'starting' | 'recording' | 'interrupted' | 'paused' | 'stopping';
export type AudioSourceKind = 'microphone' | 'meeting';

export interface MeetingRecorderSnapshot {
  status: MeetingRecorderStatus;
  conversationId: number | null;
  recordingId: number | null;
  title: string;
  /** Path of the recorded conversation, for the link of the floating bar. */
  returnHref: string | null;
  uploaded: number;
  queued: number;
  /** Meeting audio (shared tab or screen) is being mixed in. */
  meetingAudio: boolean;
  microphoneLabel: string;
  /** The microphone is being recovered (with meeting audio the recording goes on meanwhile). */
  microphoneLost: boolean;
  /** Sources that have delivered no sound for a while. */
  silent: { microphone: boolean; meeting: boolean };
  /** Uploads are failing: the audio waits in this device. */
  offline: string | null;
  notice: string | null;
  error: string | null;
  /** The recorded conversation is on screen with its own controls (the floating bar steps aside). */
  inlineVisible: boolean;
  /** Grows every time the list of recordings of the server changed. */
  revision: number;
}

export interface AudioGraph {
  stream: MediaStream;
  /** Clock of the audio engine, in seconds. */
  now: () => number;
  /** Resolves true once the engine is really running. */
  ready: () => Promise<boolean>;
  resume: () => void;
  setSource: (kind: AudioSourceKind, stream: MediaStream | null) => void;
  /** Peak 0..1 of the last second of ONE source. */
  peak: (kind: AudioSourceKind) => number;
  /** Peak 0..1 of the mix right now (level meter). */
  level: () => number;
  close: () => void;
}

export interface PendingRecording {
  id: number;
  conversationId: number;
  title: string;
  savedAt: number;
  /** Audio already on the server when it was last saved. */
  recordedMs?: number;
  /** Last sign of life of the tab that records (0 = that tab closed). */
  aliveAt?: number;
}

export interface MeetingRecorderDeps {
  fetch: (input: string, init?: RequestInit) => Promise<Response>;
  isSupported: () => boolean;
  mimeType: () => string;
  openMicrophone: (deviceId: string | null) => Promise<MediaStream>;
  openMeetingAudio: () => Promise<MediaStream>;
  createGraph: () => AudioGraph;
  createRecorder: (stream: MediaStream, mimeType: string) => MediaRecorder;
  /** Repeating timer that keeps its pace in a hidden tab. Returns a cancel function. */
  createTicker: (ms: number, tick: () => void) => () => void;
  setTimeout: (fn: () => void, ms: number) => unknown;
  now: () => number;
  storage: () => Storage | null;
  /** Keeps the signed-in session alive while recording. Returns the release function. */
  holdSession: () => () => void;
}

export const TICK_MS = 1_000;
/** The audio engine stood still for this long: the recording is interrupted. */
export const STALL_MS = 3_000;
/** Audio time without a chunk after which the recorder is considered dead. */
export const NO_DATA_MS = CHUNK_INTERVAL_MS + 20_000;
export const RETRY_MS = 3_000;
/** Without a microphone for this long the recording ends with what was captured. */
export const MICROPHONE_LOSS_LIMIT_MS = 10 * 60_000;
/** Tells the server the recording is alive while no chunks go up (pause, interruption). */
export const KEEPALIVE_MS = 4 * 60_000;
/** The server takes no audio past this wall-clock time, pauses included. */
export const WALL_LIMIT_MS = MAX_RECORDING_MS + 5 * 60_000;
/** Below this peak (-54 dBFS) a source delivers no usable sound. */
export const SILENCE_PEAK = 0.002;
export const SILENCE_START_MS = 10_000;
export const SILENCE_LATER_MS = 30_000;
const HEARTBEAT_MS = 5_000;
const ALIVE_WINDOW_MS = 15_000;
const FLUSH_MS = 10 * 60_000;
const STORAGE_PREFIX = 'meeting-recorder:active:';

export const pendingKey = (conversationId: number) => `${STORAGE_PREFIX}${conversationId}`;

export function readPending(storage: Storage | null, conversationId: number): PendingRecording | null {
  try {
    const raw = storage?.getItem(pendingKey(conversationId));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as PendingRecording;
    return typeof parsed?.id === 'number' ? parsed : null;
  } catch {
    return null;
  }
}

/** Another tab is recording it right now: it is not an interrupted recording. */
export function isPendingAlive(pending: PendingRecording, now: number): boolean {
  return Boolean(pending.aliveAt) && now - (pending.aliveAt ?? 0) < ALIVE_WINDOW_MS;
}

export function captureErrorMessage(error: unknown): string {
  const name = (error as { name?: string } | null)?.name;
  if (name === 'NotAllowedError' || name === 'SecurityError') return 'El navegador no dio permiso para usar el micrófono. Revise los permisos del sitio.';
  if (name === 'NotFoundError' || name === 'OverconstrainedError') return 'No se encontró un micrófono en este equipo.';
  if (name === 'NotReadableError') return 'El micrófono está ocupado por otra aplicación.';
  return error instanceof Error && error.message ? error.message : 'No se pudo iniciar la grabación.';
}

const IDLE: MeetingRecorderSnapshot = {
  status: 'idle',
  conversationId: null,
  recordingId: null,
  title: '',
  returnHref: null,
  uploaded: 0,
  queued: 0,
  meetingAudio: false,
  microphoneLabel: '',
  microphoneLost: false,
  silent: { microphone: false, meeting: false },
  offline: null,
  notice: null,
  error: null,
  inlineVisible: false,
  revision: 0,
};
export const IDLE_SNAPSHOT = IDLE;

const OFFLINE_NOTICE = brandText('Sin conexión con SynerLink: el audio se guarda en este equipo y se envía al reconectar. No cierre esta pestaña.');
const SIGNED_OUT_NOTICE = brandText('Su sesión de SynerLink se cerró: el audio se guarda en este equipo. Inicie sesión en otra pestaña para enviarlo.');
/** Answers that will not change by retrying: the server takes no more audio. */
const FINAL_STATUSES = new Set([400, 403, 404, 409, 413]);

interface Chunk {
  segment: number;
  seq: number;
  blob: Blob;
  endMs: number;
  tries: number;
}

interface Segment {
  index: number;
  seq: number;
  recorder: MediaRecorder;
  closing: boolean;
  closed: Promise<void>;
}

interface SilenceWatch {
  heardAtMs: number;
  everHeard: boolean;
}

interface Run {
  id: number | null;
  conversationId: number;
  title: string;
  mime: string;
  startedAt: number;
  deviceId: string | null;
  graph: AudioGraph | null;
  microphone: MediaStream | null;
  meeting: MediaStream | null;
  segment: Segment | null;
  nextSegment: number;
  baseMs: number;
  /** Engine clock when the current stretch started; null = the clock is stopped. */
  anchor: number | null;
  lastChunkMs: number;
  savedMs: number;
  queue: Chunk[];
  uploading: boolean;
  wake: (() => void) | null;
  /** A lost source (or a pause on top of it) needs a new segment to go on. */
  needsRebuild: boolean;
  lostAt: number | null;
  attemptId: number;
  attempting: boolean;
  nextAttemptAt: number;
  switching: boolean;
  tickWall: number;
  tickAudio: number;
  stalledMs: number;
  lastContactAt: number;
  lastHeartbeatAt: number;
  silence: Record<AudioSourceKind, SilenceWatch>;
  heard: boolean;
  resumed: boolean;
  signedOut: boolean;
  ending: Promise<void> | null;
  stopTicker: (() => void) | null;
  releaseHold: (() => void) | null;
}

export function gapNotice(ms: number): string {
  const total = Math.max(1, Math.round(ms / 1000));
  const minutes = Math.floor(total / 60);
  const seconds = total % 60;
  const text = minutes > 0 ? `${minutes} min${seconds > 0 ? ` ${seconds} s` : ''}` : `${seconds} s`;
  return `La grabación se interrumpió durante ${text} y ya continuó. Ese lapso no quedó grabado.`;
}

const stopTracks = (stream: MediaStream | null) => stream?.getTracks().forEach((t) => t.stop());
const hasLiveAudio = (stream: MediaStream | null) => Boolean(stream?.getAudioTracks().some((t) => t.readyState === 'live'));

async function jsonOrError(res: Response): Promise<Record<string, unknown>> {
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) throw Object.assign(new Error(typeof data.error === 'string' ? data.error : `Error ${res.status}`), { status: res.status });
  return data;
}

export function createMeetingRecorderSession(deps: MeetingRecorderDeps) {
  let snapshot: MeetingRecorderSnapshot = IDLE;
  let run: Run | null = null;
  let leaving = false;
  const listeners = new Set<() => void>();
  const inline = new Map<number, number>();

  const set = (patch: Partial<MeetingRecorderSnapshot>) => {
    const next = { ...snapshot, ...patch };
    next.inlineVisible = next.conversationId !== null && (inline.get(next.conversationId) ?? 0) > 0;
    snapshot = next;
    listeners.forEach((l) => l());
  };
  const isStatus = (...statuses: MeetingRecorderStatus[]) => statuses.includes(snapshot.status);
  const wait = (ms: number) => new Promise<void>((resolve) => void deps.setTimeout(() => resolve(), ms));

  /* ───────────── Clock and storage ───────────── */

  const elapsedOf = (r: Run) => r.baseMs + (r.anchor !== null && r.graph ? Math.max(0, (r.graph.now() - r.anchor) * 1000) : 0);

  function freezeClock(r: Run) {
    r.baseMs = elapsedOf(r);
    r.anchor = null;
  }

  function startClock(r: Run) {
    r.anchor = r.graph!.now();
    r.tickWall = deps.now();
    r.tickAudio = r.anchor;
    r.stalledMs = 0;
  }

  function savePending(r: Run, aliveAt = deps.now()) {
    if (r.id === null) return;
    try {
      const value: PendingRecording = { id: r.id, conversationId: r.conversationId, title: r.title, savedAt: r.startedAt, recordedMs: Math.round(r.savedMs), aliveAt };
      deps.storage()?.setItem(pendingKey(r.conversationId), JSON.stringify(value));
    } catch {
      /* private mode: no resume after a reload, the server still closes it */
    }
  }

  function clearPending(conversationId: number) {
    try {
      deps.storage()?.removeItem(pendingKey(conversationId));
    } catch {
      /* private mode */
    }
  }

  /* ───────────── Uploads ───────────── */

  const syncQueue = (r: Run) => {
    if (run === r) set({ queued: r.queue.length });
  };

  async function pump(r: Run): Promise<void> {
    if (r.uploading || r.id === null) return;
    r.uploading = true;
    try {
      while (run === r && r.queue.length > 0) {
        const chunk = r.queue[0];
        try {
          const res = await deps.fetch(`/api/meeting-recordings/${r.id}/chunks?segment=${chunk.segment}&seq=${chunk.seq}`, {
            method: 'PUT',
            body: chunk.blob,
            headers: { 'Content-Type': 'application/octet-stream' },
          });
          if (run !== r) return;
          if (FINAL_STATUSES.has(res.status)) {
            const data = (await res.json().catch(() => ({}))) as { error?: string };
            r.queue = [];
            syncQueue(r);
            void end(r, 'rejected', data.error ?? 'El servidor ya no admite audio para esta grabación.');
            return;
          }
          r.signedOut = res.status === 401;
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          r.queue.shift();
          r.savedMs = Math.max(r.savedMs, chunk.endMs);
          r.lastContactAt = deps.now();
          if (!r.ending) savePending(r);
          set({ uploaded: snapshot.uploaded + 1, queued: r.queue.length, offline: null });
        } catch {
          if (run !== r) return;
          chunk.tries += 1;
          set({ queued: r.queue.length, offline: r.signedOut ? SIGNED_OUT_NOTICE : OFFLINE_NOTICE });
          const delay = Math.min(30_000, 1000 * 2 ** Math.min(chunk.tries, 5));
          await Promise.race([wait(delay), new Promise<void>((resolve) => (r.wake = resolve))]);
          r.wake = null;
        }
      }
    } finally {
      r.uploading = false;
    }
  }

  async function flush(r: Run, timeoutMs: number): Promise<boolean> {
    const until = deps.now() + timeoutMs;
    while (run === r && r.queue.length > 0 && deps.now() < until) {
      void pump(r);
      await wait(250);
    }
    return r.queue.length === 0;
  }

  /* ───────────── Segments ───────────── */

  function startSegment(r: Run) {
    const recorder = deps.createRecorder(r.graph!.stream, r.mime);
    let resolveClosed: () => void = () => undefined;
    const segment: Segment = {
      index: r.nextSegment,
      seq: 0,
      recorder,
      closing: false,
      closed: new Promise<void>((resolve) => (resolveClosed = resolve)),
    };
    r.nextSegment += 1;
    recorder.ondataavailable = (event) => {
      if (run !== r || !event.data || event.data.size === 0) return;
      const endMs = elapsedOf(r);
      r.queue.push({ segment: segment.index, seq: segment.seq++, blob: event.data, endMs, tries: 0 });
      if (r.segment === segment) r.lastChunkMs = endMs;
      syncQueue(r);
      void pump(r);
    };
    recorder.onerror = () => {
      if (r.segment === segment) lose(r, 'recorder');
    };
    recorder.onstop = () => {
      resolveClosed();
      if (!segment.closing && r.segment === segment) lose(r, 'recorder');
    };
    recorder.start(CHUNK_INTERVAL_MS);
    r.segment = segment;
    r.lastChunkMs = r.baseMs;
    startClock(r);
  }

  /** Stops the recorder; its last chunk goes to the queue before this resolves. */
  async function closeSegment(r: Run): Promise<void> {
    const segment = r.segment;
    if (!segment) return;
    segment.closing = true;
    r.segment = null;
    try {
      if (segment.recorder.state === 'inactive') return;
      segment.recorder.stop();
    } catch {
      return;
    }
    await Promise.race([segment.closed, wait(3_000)]);
  }

  /* ───────────── Sources ───────────── */

  const labelOf = (stream: MediaStream | null) => stream?.getAudioTracks()[0]?.label ?? '';

  function resetSilence(r: Run, kind: AudioSourceKind) {
    r.silence[kind] = { heardAtMs: elapsedOf(r), everHeard: false };
    if (snapshot.silent[kind]) set({ silent: { ...snapshot.silent, [kind]: false } });
  }

  function attachMicrophone(r: Run, stream: MediaStream) {
    r.microphone = stream;
    for (const track of stream.getAudioTracks()) {
      const lost = () => {
        if (run === r && r.microphone === stream && !r.switching) onMicrophoneLost(r);
      };
      track.addEventListener('ended', lost);
      track.addEventListener('mute', lost);
    }
    set({ microphoneLabel: labelOf(stream) });
  }

  function attachMeetingAudio(r: Run, stream: MediaStream) {
    r.meeting = stream;
    stream.getAudioTracks().forEach((track) =>
      track.addEventListener('ended', () => {
        if (run !== r || r.meeting !== stream) return;
        r.meeting = null;
        r.graph?.setSource('meeting', null);
        set({ meetingAudio: false, silent: { ...snapshot.silent, meeting: false } });
        if (!r.microphone && isStatus('recording')) lose(r, 'microphone');
        else set({ notice: 'Se dejó de compartir el audio de la reunión: se sigue grabando el micrófono.' });
      })
    );
  }

  async function openMicrophone(deviceId: string | null): Promise<MediaStream> {
    const stream = await deps.openMicrophone(deviceId);
    const track = stream.getAudioTracks()[0];
    if (track && track.readyState === 'live' && track.muted) {
      // Some systems deliver the track muted for an instant.
      await Promise.race([wait(2_000), new Promise<void>((resolve) => track.addEventListener('unmute', () => resolve(), { once: true }))]);
    }
    if (!track || track.readyState !== 'live' || track.muted) {
      stopTracks(stream);
      throw new Error('El micrófono está silenciado o no entrega audio.');
    }
    return stream;
  }

  async function buildGraph(r: Run): Promise<AudioGraph> {
    const graph = deps.createGraph();
    if (!(await graph.ready())) {
      graph.close();
      throw new Error('El navegador no activó el audio. Toque la página e intente de nuevo.');
    }
    if (r.microphone) graph.setSource('microphone', r.microphone);
    if (r.meeting) graph.setSource('meeting', r.meeting);
    return graph;
  }

  /* ───────────── Interruptions ───────────── */

  function onMicrophoneLost(r: Run) {
    if (!isStatus('recording', 'paused')) return;
    const lost = r.microphone;
    r.microphone = null;
    if (hasLiveAudio(r.meeting)) {
      // The meeting audio is still being recorded: the microphone is plugged back in when it answers.
      r.graph?.setSource('microphone', null);
      stopTracks(lost);
      r.lostAt = deps.now();
      r.nextAttemptAt = deps.now();
      set({ microphoneLost: true, silent: { ...snapshot.silent, microphone: false } });
      if (isStatus('recording')) void recover(r);
      return;
    }
    stopTracks(lost);
    if (isStatus('paused')) {
      r.needsRebuild = true;
      return;
    }
    lose(r, 'microphone');
  }

  /** No audio is being captured: stop counting, close the segment and look for the microphone. */
  function lose(r: Run, reason: 'microphone' | 'recorder' | 'stalled' | 'no-data') {
    if (run !== r || !isStatus('recording')) return;
    freezeClock(r);
    if (reason === 'no-data') r.baseMs = r.lastChunkMs;
    r.needsRebuild = true;
    r.lostAt = deps.now();
    r.nextAttemptAt = deps.now();
    set({ status: 'interrupted', microphoneLost: true, silent: { microphone: false, meeting: false } });
    void recover(r);
  }

  async function releaseCapture(r: Run) {
    await closeSegment(r);
    const graph = r.graph;
    const microphone = r.microphone;
    r.graph = null;
    r.microphone = null;
    stopTracks(microphone);
    graph?.close();
  }

  async function recover(r: Run, force = false): Promise<void> {
    if (run !== r || (r.attempting && !force)) return;
    const attempt = ++r.attemptId;
    const current = () => run === r && r.attemptId === attempt && isStatus('interrupted', 'recording');
    r.attempting = true;
    let microphone: MediaStream | null = null;
    try {
      if (r.needsRebuild) await releaseCapture(r);
      if (!current()) return;
      try {
        microphone = await openMicrophone(r.deviceId);
      } catch (error) {
        // Without a microphone the meeting audio alone is still worth recording.
        if (!r.needsRebuild || !hasLiveAudio(r.meeting)) throw error;
      }
      if (!current()) return stopTracks(microphone);
      if (r.needsRebuild) {
        if (r.nextSegment >= MAX_SEGMENTS) {
          stopTracks(microphone);
          void end(r, 'segments');
          return;
        }
        if (microphone) attachMicrophone(r, microphone);
        const graph = await buildGraph(r);
        if (!current()) {
          graph.close();
          stopTracks(microphone);
          return;
        }
        r.graph = graph;
        startSegment(r);
        r.needsRebuild = false;
        resetSilence(r, 'microphone');
        resetSilence(r, 'meeting');
        const gap = r.lostAt !== null ? deps.now() - r.lostAt : 0;
        if (microphone) r.lostAt = null;
        set({
          status: 'recording',
          microphoneLost: !microphone,
          notice: gap >= 1_000 ? gapNotice(gap) : snapshot.notice,
        });
      } else if (microphone) {
        attachMicrophone(r, microphone);
        r.graph?.setSource('microphone', microphone);
        resetSilence(r, 'microphone');
        r.lostAt = null;
        set({ microphoneLost: false, notice: 'El micrófono se recuperó y ya se está grabando de nuevo.' });
      }
    } catch {
      if (microphone) {
        stopTracks(microphone);
        if (r.microphone === microphone) r.microphone = null;
      }
      r.nextAttemptAt = deps.now() + RETRY_MS;
    } finally {
      if (r.attemptId === attempt) r.attempting = false;
    }
  }

  /* ───────────── Every second ───────────── */

  function watchEngine(r: Run) {
    const wall = deps.now();
    const audio = r.graph!.now();
    const wallDelta = wall - r.tickWall;
    const audioDelta = (audio - r.tickAudio) * 1000;
    r.tickWall = wall;
    r.tickAudio = audio;
    if (audioDelta > 50) {
      r.stalledMs = 0;
      // The computer slept and the engine woke up by itself: say what was not recorded.
      if (wallDelta - audioDelta > STALL_MS) {
        set({ notice: gapNotice(wallDelta - audioDelta) });
      }
      return;
    }
    r.graph!.resume();
    r.stalledMs += wallDelta;
    if (r.stalledMs >= STALL_MS) lose(r, 'stalled');
  }

  function watchSilence(r: Run, elapsed: number) {
    const silent = { ...snapshot.silent };
    for (const kind of ['microphone', 'meeting'] as const) {
      const active = kind === 'microphone' ? r.microphone : r.meeting;
      const state = r.silence[kind];
      if (!active) {
        silent[kind] = false;
        continue;
      }
      if (r.graph!.peak(kind) >= SILENCE_PEAK) {
        r.silence[kind] = { heardAtMs: elapsed, everHeard: true };
        r.heard = true;
        silent[kind] = false;
      } else if (elapsed - state.heardAtMs >= (state.everHeard ? SILENCE_LATER_MS : SILENCE_START_MS)) {
        silent[kind] = true;
      }
    }
    if (silent.microphone !== snapshot.silent.microphone || silent.meeting !== snapshot.silent.meeting) set({ silent });
  }

  function tick(r: Run) {
    if (run !== r || !isStatus('recording', 'interrupted', 'paused')) return;
    const now = deps.now();
    if (now - r.startedAt >= WALL_LIMIT_MS) return void end(r, 'limit');
    if (isStatus('recording')) {
      watchEngine(r);
      if (!isStatus('recording')) return;
      const elapsed = elapsedOf(r);
      if (elapsed >= MAX_RECORDING_MS) return void end(r, 'limit');
      if (elapsed - r.lastChunkMs > NO_DATA_MS) return lose(r, 'no-data');
      watchSilence(r, elapsed);
    }
    if (isStatus('interrupted') && r.lostAt !== null && now - r.lostAt >= MICROPHONE_LOSS_LIMIT_MS) return void end(r, 'microphone');
    if ((isStatus('interrupted') || (isStatus('recording') && !r.microphone)) && now >= r.nextAttemptAt) void recover(r);
    if (now - r.lastHeartbeatAt >= HEARTBEAT_MS) {
      r.lastHeartbeatAt = now;
      savePending(r);
    }
    if (now - r.lastContactAt >= KEEPALIVE_MS) {
      r.lastContactAt = now;
      void deps.fetch(`/api/meeting-recordings/${r.id}/keepalive`, { method: 'POST' }).catch(() => undefined);
    }
  }

  /* ───────────── Start, resume, end ───────────── */

  function newRun(conversationId: number, title: string, deviceId: string | null): Run {
    const now = deps.now();
    return {
      id: null,
      conversationId,
      title,
      mime: deps.mimeType(),
      startedAt: now,
      deviceId,
      graph: null,
      microphone: null,
      meeting: null,
      segment: null,
      nextSegment: 0,
      baseMs: 0,
      anchor: null,
      lastChunkMs: 0,
      savedMs: 0,
      queue: [],
      uploading: false,
      wake: null,
      needsRebuild: false,
      lostAt: null,
      attemptId: 0,
      attempting: false,
      nextAttemptAt: 0,
      switching: false,
      tickWall: now,
      tickAudio: 0,
      stalledMs: 0,
      lastContactAt: now,
      lastHeartbeatAt: now,
      silence: { microphone: { heardAtMs: 0, everHeard: false }, meeting: { heardAtMs: 0, everHeard: false } },
      heard: false,
      resumed: false,
      signedOut: false,
      ending: null,
      stopTicker: null,
      releaseHold: deps.holdSession(),
    };
  }

  function dispose(r: Run) {
    r.attemptId += 1;
    r.stopTicker?.();
    r.releaseHold?.();
    r.stopTicker = null;
    r.releaseHold = null;
    stopTracks(r.microphone);
    stopTracks(r.meeting);
    r.graph?.close();
    r.microphone = null;
    r.meeting = null;
    r.graph = null;
    r.wake?.();
  }

  /** Back to idle; the conversation is kept only while there is something to tell the person. */
  function goIdle(r: Run, message: { error?: string | null; notice?: string | null } = {}) {
    dispose(r);
    if (run === r) run = null;
    const keep = Boolean(message.error || message.notice);
    set({
      ...IDLE,
      revision: snapshot.revision + 1,
      error: message.error ?? null,
      notice: message.notice ?? null,
      conversationId: keep ? r.conversationId : null,
      title: keep ? r.title : '',
      returnHref: keep ? snapshot.returnHref : null,
    });
  }

  function busyMessage(conversationId: number): string | null {
    if (!isStatus('idle')) {
      return snapshot.conversationId === conversationId
        ? 'Esta conversación ya se está grabando.'
        : `Ya hay una grabación en curso en otra conversación: ${snapshot.title || 'reunión sin nombre'}. Deténgala o descártela antes de empezar otra.`;
    }
    if (!deps.isSupported()) return 'Este navegador no permite grabar audio. Use Chrome, Edge o Safari actualizados.';
    return null;
  }

  async function capture(r: Run, includeMeetingAudio: boolean): Promise<boolean> {
    const microphone = await openMicrophone(r.deviceId);
    if (run !== r) {
      stopTracks(microphone);
      return false;
    }
    attachMicrophone(r, microphone);
    if (includeMeetingAudio) {
      let meeting: MediaStream | null = null;
      try {
        meeting = await deps.openMeetingAudio();
      } catch {
        /* the person closed the picker */
      }
      if (run !== r) {
        stopTracks(meeting);
        return false;
      }
      if (hasLiveAudio(meeting)) attachMeetingAudio(r, meeting!);
      else {
        stopTracks(meeting);
        set({ notice: 'No se compartió audio de la reunión: se graba solo el micrófono. Al compartir, marque la opción de compartir el audio.' });
      }
    }
    const graph = await buildGraph(r);
    if (run !== r) {
      graph.close();
      return false;
    }
    r.graph = graph;
    return true;
  }

  function beginRecording(r: Run) {
    startSegment(r);
    r.lastContactAt = deps.now();
    r.lastHeartbeatAt = deps.now();
    r.stopTicker = deps.createTicker(TICK_MS, () => tick(r));
    savePending(r);
    set({ status: 'recording', recordingId: r.id, title: r.title, meetingAudio: Boolean(r.meeting), revision: snapshot.revision + 1 });
    // The microphone may have gone while the server was answering.
    if (!r.microphone || !hasLiveAudio(r.microphone)) onMicrophoneLost(r);
  }

  async function start(options: {
    conversationId: number;
    title: string;
    includeMeetingAudio: boolean;
    returnHref: string | null;
    deviceId?: string | null;
  }): Promise<string | null> {
    const busy = busyMessage(options.conversationId);
    if (busy) return busy;
    const r = newRun(options.conversationId, options.title, options.deviceId ?? null);
    run = r;
    set({ ...IDLE, revision: snapshot.revision, status: 'starting', conversationId: r.conversationId, title: r.title, returnHref: options.returnHref });
    try {
      if (!(await capture(r, options.includeMeetingAudio))) return null;
      const data = await jsonOrError(
        await deps.fetch('/api/meeting-recordings', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ conversationId: r.conversationId, title: r.title, mimeType: r.mime || 'audio/webm', withMeetingAudio: Boolean(r.meeting) }),
        })
      );
      const recording = data.recording as { id: number; title: string };
      if (run !== r) {
        void discardOnServer(recording.id);
        return null;
      }
      r.id = recording.id;
      r.title = recording.title;
      r.startedAt = deps.now();
      beginRecording(r);
    } catch (error) {
      if (run !== r) return null;
      if (r.id !== null) {
        void discardOnServer(r.id);
        clearPending(r.conversationId);
      }
      goIdle(r, { error: captureErrorMessage(error) });
    }
    return null;
  }

  /** Continues a recording interrupted by a reload (new segment). */
  async function resumePending(pending: PendingRecording, returnHref: string | null): Promise<string | null> {
    const busy = busyMessage(pending.conversationId);
    if (busy) return busy;
    const r = newRun(pending.conversationId, pending.title, null);
    run = r;
    r.resumed = true;
    set({ ...IDLE, revision: snapshot.revision, status: 'starting', conversationId: r.conversationId, title: r.title, returnHref });
    try {
      if (!(await capture(r, false))) return null;
      const data = await jsonOrError(await deps.fetch(`/api/meeting-recordings/${pending.id}/resume`, { method: 'POST' }));
      if (run !== r) return null;
      const recording = data.recording as { startedAt: string };
      r.id = pending.id;
      r.nextSegment = Number(data.segment) || 0;
      // Only what was recorded counts: never the time the page was closed.
      const recordedMs = pending.recordedMs ?? Number(data.recordedMs);
      r.baseMs = Number.isFinite(recordedMs) && recordedMs > 0 ? recordedMs : 0;
      r.savedMs = r.baseMs;
      r.silence.microphone.heardAtMs = r.baseMs;
      const startedAt = new Date(recording.startedAt).getTime();
      r.startedAt = Number.isFinite(startedAt) ? Math.min(startedAt, deps.now()) : deps.now();
      beginRecording(r);
    } catch (error) {
      if (run !== r) return null;
      const status = (error as { status?: number }).status;
      // The server already closed it: nothing left to continue. Any other failure can be retried.
      if (status === 404 || status === 409) clearPending(r.conversationId);
      goIdle(r, { error: captureErrorMessage(error) });
    }
    return null;
  }

  /** Finishes an interrupted recording without continuing: transcribe what was uploaded. */
  async function finishPending(pending: PendingRecording): Promise<string | null> {
    try {
      await jsonOrError(await finishOnServer(pending.id, pending.recordedMs));
    } catch (error) {
      if (!(error as { status?: number }).status) return brandText('Sin conexión con SynerLink. Intente de nuevo.');
      clearPending(pending.conversationId);
      return captureErrorMessage(error);
    } finally {
      set({ revision: snapshot.revision + 1 });
    }
    clearPending(pending.conversationId);
    return null;
  }

  const finishOnServer = (id: number, durationMs: number | undefined) =>
    deps.fetch(`/api/meeting-recordings/${id}/finish`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(durationMs ? { durationMs: Math.round(durationMs) } : {}),
    });

  async function discardOnServer(id: number): Promise<boolean> {
    for (let i = 0; i < 3; i += 1) {
      try {
        const res = await deps.fetch(`/api/meeting-recordings/${id}`, { method: 'DELETE' });
        if (res.ok || res.status === 404) return true;
      } catch {
        /* retried below */
      }
      await wait(1_000 * 2 ** i);
    }
    return false;
  }

  type EndReason = 'user' | 'limit' | 'microphone' | 'segments' | 'rejected' | 'logout';

  function end(r: Run, reason: EndReason, detail: string | null = null, flushMs = FLUSH_MS): Promise<void> {
    if (run !== r) return Promise.resolve();
    if (r.ending) return r.ending;
    freezeClock(r);
    const durationMs = r.baseMs;
    r.attemptId += 1;
    set({ status: 'stopping', microphoneLost: false, silent: { microphone: false, meeting: false } });
    r.ending = (async () => {
      await closeSegment(r);
      stopTracks(r.microphone);
      stopTracks(r.meeting);
      r.graph?.close();
      r.microphone = null;
      r.meeting = null;
      r.graph = null;
      const flushed = await flush(r, flushMs);
      if (run !== r) return;
      let error = reason === 'rejected' ? detail : null;
      if (!flushed) error = 'No se pudo enviar todo el audio. Se transcribirá lo que alcanzó a llegar.';
      try {
        await jsonOrError(await finishOnServer(r.id!, durationMs));
        clearPending(r.conversationId);
      } catch (e) {
        // Without an answer it stays offered as interrupted in its conversation.
        if ((e as { status?: number }).status) clearPending(r.conversationId);
        else savePending(r, 0);
        error = error ?? captureErrorMessage(e);
      }
      if (run !== r) return;
      const notices: Partial<Record<EndReason, string>> = {
        limit: 'La grabación llegó al máximo de 3 horas y se detuvo sola. Ya quedó en la lista para transcribir.',
        microphone: 'La grabación se terminó porque el micrófono no volvió a responder en 10 minutos. Se conserva lo que alcanzó a grabarse.',
        segments: 'La grabación se interrumpió demasiadas veces y se terminó. Se conserva lo que alcanzó a grabarse.',
      };
      const silentNotice =
        !r.heard && !r.resumed && durationMs >= SILENCE_START_MS
          ? 'No se captó ningún sonido en esta grabación. Revise el micrófono y el audio compartido antes de grabar de nuevo.'
          : null;
      goIdle(r, { error, notice: notices[reason] ?? silentNotice });
    })();
    return r.ending;
  }

  return {
    getSnapshot: () => snapshot,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    elapsedMs: () => (run ? elapsedOf(run) : 0),
    level: () => (run?.graph && isStatus('recording') ? run.graph.level() : 0),
    isActive: () => !isStatus('idle'),
    start,
    resumePending,
    finishPending,
    pause() {
      const r = run;
      if (!r || !isStatus('recording', 'interrupted')) return;
      freezeClock(r);
      r.attemptId += 1;
      r.attempting = false;
      try {
        if (r.segment?.recorder.state === 'recording') r.segment.recorder.pause();
      } catch {
        r.needsRebuild = true;
      }
      set({ status: 'paused', microphoneLost: false, silent: { microphone: false, meeting: false } });
    },
    resume() {
      const r = run;
      if (!r || !isStatus('paused')) return;
      const recorder = r.segment?.recorder;
      if (!r.needsRebuild && recorder?.state === 'paused' && r.graph) {
        recorder.resume();
        startClock(r);
        resetSilence(r, 'microphone');
        resetSilence(r, 'meeting');
        set({ status: 'recording', microphoneLost: !r.microphone });
        if (!r.microphone) void recover(r);
        return;
      }
      r.needsRebuild = true;
      r.lostAt = deps.now();
      r.nextAttemptAt = deps.now();
      set({ status: 'interrupted', microphoneLost: true });
      void recover(r);
    },
    stop(): Promise<void> {
      return run && isStatus('recording', 'interrupted', 'paused') ? end(run, 'user') : Promise.resolve();
    },
    async discard(): Promise<void> {
      const r = run;
      if (!r) return;
      run = null;
      const segment = r.segment;
      if (segment) {
        segment.closing = true;
        try {
          if (segment.recorder.state !== 'inactive') segment.recorder.stop();
        } catch {
          /* already stopped */
        }
      }
      clearPending(r.conversationId);
      goIdle(r);
      if (r.id === null) return;
      const done = await discardOnServer(r.id);
      if (done) set({ revision: snapshot.revision + 1 });
      else if (isStatus('idle')) {
        set({ conversationId: r.conversationId, title: r.title, error: 'No se pudo confirmar el descarte con el servidor. Cuando vuelva la conexión, borre la reunión desde la lista de reuniones.' });
      }
    },
    /** Changes the microphone of the recording in course without cutting it. Returns the error, if any. */
    async changeMicrophone(deviceId: string): Promise<string | null> {
      const r = run;
      if (!r || !isStatus('recording', 'interrupted', 'paused')) return null;
      const previousDevice = r.deviceId;
      r.deviceId = deviceId;
      if (isStatus('interrupted')) {
        await recover(r, true);
        return null;
      }
      if (r.needsRebuild || !r.graph) return null;
      r.switching = true;
      try {
        const next = await openMicrophone(deviceId);
        if (run !== r || !r.graph || !isStatus('recording', 'paused')) {
          stopTracks(next);
          return null;
        }
        const previous = r.microphone;
        attachMicrophone(r, next);
        r.graph.setSource('microphone', next);
        stopTracks(previous);
        r.lostAt = null;
        resetSilence(r, 'microphone');
        set({ microphoneLost: false });
        return null;
      } catch (error) {
        r.deviceId = previousDevice;
        return `No se pudo usar ese micrófono; la grabación sigue con el anterior. ${captureErrorMessage(error)}`;
      } finally {
        r.switching = false;
        const track = r.microphone?.getAudioTracks()[0];
        if (run === r && track && (track.readyState !== 'live' || track.muted)) onMicrophoneLost(r);
      }
    },
    /** The person came back, a device was plugged in or «Reintentar» was pressed: try again now. */
    retry() {
      const r = run;
      if (!r) return;
      r.wake?.();
      if (isStatus('interrupted') || (isStatus('recording') && !r.microphone)) void recover(r, true);
    },
    onOnline() {
      run?.wake?.();
      if (run) void pump(run);
    },
    /** Before signing out: close it cleanly while the session is still valid. Never blocks for long. */
    async finishForLogout(timeoutMs = 8_000): Promise<void> {
      const r = run;
      if (!r) return;
      if (r.id === null) {
        run = null;
        goIdle(r);
        return;
      }
      await Promise.race([end(r, 'logout', null, timeoutMs - 1_000), wait(timeoutMs)]);
      if (run === r) savePending(r, 0);
      leaving = true;
    },
    shouldWarnBeforeUnload: () => !isStatus('idle') && !leaving,
    /** The page is going away: the conversation offers to continue right after the reload. */
    onPageHide() {
      if (run && run.id !== null) savePending(run, 0);
    },
    attachInline(conversationId: number) {
      inline.set(conversationId, (inline.get(conversationId) ?? 0) + 1);
      set({});
      return () => {
        const n = (inline.get(conversationId) ?? 1) - 1;
        if (n > 0) inline.set(conversationId, n);
        else inline.delete(conversationId);
        set({});
      };
    },
    dismissMessages() {
      if (isStatus('idle')) set({ ...IDLE, revision: snapshot.revision });
      else set({ error: null, notice: null });
    },
  };
}

export type MeetingRecorderSession = ReturnType<typeof createMeetingRecorderSession>;
