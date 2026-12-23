/**
 * Browser wiring of the app-level meeting recorder (see recorder-session.ts).
 *
 * One session per page, created lazily on the client and kept in module scope: client-side navigation
 * (another conversation, another SynerLink section) never ends a recording. Only a full page load does,
 * and the page asks for confirmation first.
 */
import { holdSessionActivity } from '../auth/account-security/activity-hold';
import { createWorkerTicker } from '../chat/voice-call-browser';
import { openMicrophone } from '../media/shared-microphone';
import { pickMeetingMimeType } from './rules';
import { createMeetingRecorderSession, type AudioGraph, type AudioSourceKind, type MeetingRecorderSession } from './recorder-session';

const MIC_PROCESSING: MediaTrackConstraints = { echoCancellation: true, noiseSuppression: true, autoGainControl: true };

function peakOf(analyser: AnalyserNode, buffer: Float32Array<ArrayBuffer>): number {
  analyser.getFloatTimeDomainData(buffer);
  let peak = 0;
  for (const v of buffer) {
    const abs = v < 0 ? -v : v;
    if (abs > peak) peak = abs;
  }
  return peak;
}

function createGraph(): AudioGraph {
  const Ctor = (window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext) as typeof AudioContext;
  const ctx = new Ctor();
  const destination = ctx.createMediaStreamDestination();
  const meter = ctx.createAnalyser();
  meter.fftSize = 1024;
  const meterBuffer = new Float32Array(meter.fftSize);
  // ~0.7 s of audio at 48 kHz: read once per second it sees most of what each source delivers.
  const watchBuffer = new Float32Array(32_768);
  const sources = new Map<AudioSourceKind, { node: MediaStreamAudioSourceNode; analyser: AnalyserNode }>();
  let closed = false;
  const resume = () => {
    if (!closed && ctx.state !== 'running' && ctx.state !== 'closed') void ctx.resume().catch(() => undefined);
  };
  ctx.onstatechange = resume;

  return {
    stream: destination.stream,
    now: () => ctx.currentTime,
    ready: async () => {
      for (let i = 0; i < 20; i += 1) {
        resume();
        if (ctx.state === 'running') return true;
        await new Promise((r) => window.setTimeout(r, 150));
      }
      return false;
    },
    resume,
    setSource(kind, stream) {
      const old = sources.get(kind);
      if (old) {
        old.node.disconnect();
        old.analyser.disconnect();
        sources.delete(kind);
      }
      const tracks = stream?.getAudioTracks() ?? [];
      if (tracks.length === 0) return;
      const node = ctx.createMediaStreamSource(new MediaStream(tracks));
      const analyser = ctx.createAnalyser();
      analyser.fftSize = watchBuffer.length;
      node.connect(destination);
      node.connect(meter);
      node.connect(analyser);
      sources.set(kind, { node, analyser });
    },
    peak: (kind) => {
      const source = sources.get(kind);
      return source ? peakOf(source.analyser, watchBuffer) : 0;
    },
    level: () => Math.min(1, peakOf(meter, meterBuffer) * 1.4),
    close() {
      closed = true;
      ctx.onstatechange = null;
      if (ctx.state !== 'closed') void ctx.close().catch(() => undefined);
    },
  };
}

let session: MeetingRecorderSession | null = null;

export function getMeetingRecorderSession(): MeetingRecorderSession | null {
  if (typeof window === 'undefined') return null;
  if (session) return session;
  const s = createMeetingRecorderSession({
    fetch: (input, init) => window.fetch(input, init),
    isSupported: () => typeof MediaRecorder !== 'undefined' && !!navigator.mediaDevices?.getUserMedia,
    mimeType: () => pickMeetingMimeType(MediaRecorder.isTypeSupported?.bind(MediaRecorder)),
    openMicrophone: async (deviceId) => {
      if (!deviceId) return openMicrophone({ audio: MIC_PROCESSING });
      return openMicrophone({ audio: { ...MIC_PROCESSING, deviceId: { exact: deviceId } } }, { forceDevice: true });
    },
    openMeetingAudio: async () => {
      if (!navigator.mediaDevices.getDisplayMedia) throw new Error('getDisplayMedia is not available');
      const display = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: true });
      // Only the audio is kept: the video track is stopped right away.
      display.getVideoTracks().forEach((t) => t.stop());
      return display;
    },
    createGraph,
    createRecorder: (stream, mimeType) => new MediaRecorder(stream, { ...(mimeType ? { mimeType } : {}), audioBitsPerSecond: 48_000 }),
    createTicker: createWorkerTicker,
    setTimeout: (fn, ms) => window.setTimeout(fn, ms),
    now: () => Date.now(),
    storage: () => {
      try {
        return window.localStorage;
      } catch {
        return null;
      }
    },
    holdSession: holdSessionActivity,
  });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') s.retry();
  });
  navigator.mediaDevices?.addEventListener?.('devicechange', () => s.retry());
  window.addEventListener('online', () => s.onOnline());
  window.addEventListener('beforeunload', (event) => {
    if (!s.shouldWarnBeforeUnload()) return;
    event.preventDefault();
    event.returnValue = '';
  });
  window.addEventListener('pagehide', () => s.onPageHide());
  session = s;
  return s;
}

/** Every sign-out goes through here first: the audio must reach the server while the session is valid. */
export async function finishMeetingRecordingForLogout(): Promise<void> {
  await session?.finishForLogout().catch(() => undefined);
}

export interface MicrophoneOption {
  deviceId: string;
  label: string;
}

/** Microphones of this device. The browser only gives the names once it has microphone permission. */
export async function listMicrophones(): Promise<MicrophoneOption[]> {
  const devices = (await navigator.mediaDevices?.enumerateDevices?.().catch(() => [])) ?? [];
  return devices
    .filter((d) => d.kind === 'audioinput' && d.deviceId)
    .map((d, i) => ({ deviceId: d.deviceId, label: d.label || `Micrófono ${i + 1}` }));
}
