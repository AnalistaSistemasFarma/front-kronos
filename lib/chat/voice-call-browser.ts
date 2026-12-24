/**
 * Browser wiring of the app-level voice call (see voice-call-session.ts).
 *
 * One session per page, created lazily on the client. It lives in module
 * scope, so client-side navigation (another SynerLink section, another
 * conversation) never ends the call; only a full page load does, and while a
 * call is active the page asks for confirmation before unloading.
 */
import { createVoiceCallSession, type VoiceCallSession } from './voice-call-session';
import { markCallVoice } from './agent-speaking';
import { openMicrophone } from '../media/shared-microphone';

/**
 * Interval driven by a dedicated Worker: background tabs throttle page timers
 * (Chrome «intensive throttling» fires them once a minute), worker timers keep
 * their pace. Falls back to a normal interval if workers are unavailable.
 */
export function createWorkerTicker(ms: number, tick: () => void): () => void {
  try {
    const source = 'let id;onmessage=e=>{clearInterval(id);if(e.data>0)id=setInterval(()=>postMessage(0),e.data);};';
    const blobUrl = URL.createObjectURL(new Blob([source], { type: 'text/javascript' }));
    const worker = new Worker(blobUrl);
    URL.revokeObjectURL(blobUrl);
    worker.onmessage = () => tick();
    worker.postMessage(ms);
    return () => worker.terminate();
  } catch {
    const id = window.setInterval(tick, ms);
    return () => window.clearInterval(id);
  }
}

let session: VoiceCallSession | null = null;

export function getVoiceCallSession(): VoiceCallSession | null {
  if (typeof window === 'undefined') return null;
  if (session) return session;
  const s = createVoiceCallSession({
    fetch: (input, init) => window.fetch(input, init),
    getUserMedia: (constraints) => openMicrophone(constraints),
    createPeerConnection: () => new RTCPeerConnection(),
    createAudio: () => {
      const audio = new Audio();
      watchAssistantVoice(audio, () => s.getSnapshot().conversationId);
      return audio;
    },
    createTicker: createWorkerTicker,
    setTimeout: (fn, ms) => window.setTimeout(fn, ms),
    clearTimeout: (handle) => window.clearTimeout(handle as number | undefined),
    now: () => Date.now(),
    isSupported: () => window.isSecureContext && !!navigator.mediaDevices?.getUserMedia && !!window.RTCPeerConnection,
  });
  // Visibility never ends a call: coming back only refreshes it.
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') s.onVisible();
  });
  // Closing or reloading the page is the only implicit way to end a call:
  // ask first, and release the server-side call if the person confirms.
  window.addEventListener('beforeunload', (event) => {
    if (!s.isActive()) return;
    event.preventDefault();
    event.returnValue = '';
  });
  window.addEventListener('pagehide', () => s.hangUp());
  session = s;
  return s;
}

/** True while a voice call is connecting or connected in this page. */
export function isVoiceCallActive(): boolean {
  return session?.isActive() ?? false;
}

/**
 * Is the assistant speaking in the call? (2026-12-04) Measures the level of the
 * INCOMING audio (the other end, never the microphone) and marks the
 * conversation as speaking so the avatar switches version. It only reads the
 * level in this browser: nothing is recorded or sent. If the browser does not
 * allow measuring, the call goes on as usual and the avatar just does not change.
 */
function watchAssistantVoice(audio: HTMLAudioElement, currentConversation: () => number | null) {
  const THRESHOLD = 0.02;
  const HOLD_MS = 350;
  const startedAt = Date.now();
  let ctx: AudioContext | null = null;
  let analyser: AnalyserNode | null = null;
  let stream: MediaStream | null = null;
  let lastVoiceAt = 0;
  let timer: number | null = null;
  let marked: number | null = null;
  const samples = new Float32Array(1024);

  const stop = () => {
    if (timer !== null) window.clearInterval(timer);
  };
  const release = () => {
    if (marked !== null) markCallVoice(marked, false);
    marked = null;
    void ctx?.close().catch(() => {});
    ctx = null;
    analyser = null;
    stream = null;
  };

  timer = window.setInterval(() => {
    const current = audio.srcObject instanceof MediaStream ? audio.srcObject : null;
    // The call never connected (there was never audio): stop watching.
    if (!current && !stream && Date.now() - startedAt > 60_000) return stop();
    if (current !== stream) {
      const hadAudio = stream !== null;
      release();
      // It had audio and it was released: the call ended.
      if (!current) return hadAudio ? stop() : undefined;
      try {
        ctx = new AudioContext();
        analyser = ctx.createAnalyser();
        analyser.fftSize = 2048;
        ctx.createMediaStreamSource(current).connect(analyser);
        stream = current;
      } catch {
        release();
        return stop();
      }
    }
    if (!analyser) return;
    analyser.getFloatTimeDomainData(samples);
    let sum = 0;
    for (let i = 0; i < samples.length; i += 1) sum += samples[i] * samples[i];
    const level = Math.sqrt(sum / samples.length);
    const now = Date.now();
    if (level > THRESHOLD) lastVoiceAt = now;
    const speaking = now - lastVoiceAt < HOLD_MS;
    const conversationId = currentConversation();
    if (speaking && conversationId !== null) {
      if (marked !== conversationId) {
        if (marked !== null) markCallVoice(marked, false);
        marked = conversationId;
      }
      markCallVoice(conversationId, true);
    } else if (marked !== null) {
      markCallVoice(marked, false);
      marked = null;
    }
  }, 120);
}

