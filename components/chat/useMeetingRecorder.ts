'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { CHUNK_INTERVAL_MS, MAX_RECORDING_MS, pickMeetingMimeType } from '../../lib/meeting-recorder/rules';
import { holdSessionActivity } from '../../lib/auth/account-security/activity-hold';

/**
 * «Grabar reunión» recorder (2026-12-03): microphone + optional meeting audio (a tab or the screen
 * shared WITH audio), mixed with WebAudio into ONE MediaRecorder stream (opus/webm; mp4 on Safari).
 *
 * RESILIENCE:
 *   - MediaRecorder emits a chunk every CHUNK_INTERVAL_MS; each chunk is uploaded right away
 *     (PUT …/chunks?segment&seq). A closed tab loses at most ~30 s.
 *   - Upload failures stay in a queue and are retried with backoff and on the `online` event.
 *   - The recording id + segment are kept in localStorage: after a reload the panel offers to
 *     CONTINUE (new segment) or to FINISH (transcribe what was uploaded). If nobody comes back, the
 *     server sends it to the queue on its own after 15 min without chunks.
 *   - Hard stop at MAX_RECORDING_MS (3 h).
 */

export type MeetingRecorderState = 'idle' | 'starting' | 'recording' | 'paused' | 'stopping';

export interface PendingRecording {
  id: number;
  conversationId: number;
  title: string;
  savedAt: number;
}

interface QueuedChunk {
  segment: number;
  seq: number;
  blob: Blob;
  tries: number;
}

const STORAGE_PREFIX = 'meeting-recorder:active:';
const LEVEL_SAMPLE_MS = 120;

export function pendingKey(conversationId: number): string {
  return `${STORAGE_PREFIX}${conversationId}`;
}

export function readPending(conversationId: number): PendingRecording | null {
  try {
    const raw = localStorage.getItem(pendingKey(conversationId));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as PendingRecording;
    return typeof parsed?.id === 'number' ? parsed : null;
  } catch {
    return null;
  }
}

function writePending(p: PendingRecording | null, conversationId: number) {
  try {
    if (p) localStorage.setItem(pendingKey(conversationId), JSON.stringify(p));
    else localStorage.removeItem(pendingKey(conversationId));
  } catch {
    /* private mode: no resume after reload, the server still closes it */
  }
}

async function jsonOrError(res: Response): Promise<Record<string, unknown>> {
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) throw new Error(typeof data.error === 'string' ? data.error : `Error ${res.status}`);
  return data;
}

export function captureErrorMessage(error: unknown): string {
  const name = (error as { name?: string } | null)?.name;
  if (name === 'NotAllowedError' || name === 'SecurityError') return 'El navegador no dio permiso para usar el micrófono. Revise los permisos del sitio.';
  if (name === 'NotFoundError') return 'No se encontró un micrófono en este equipo.';
  if (name === 'NotReadableError') return 'El micrófono está ocupado por otra aplicación.';
  return error instanceof Error && error.message ? error.message : 'No se pudo iniciar la grabación.';
}

export function useMeetingRecorder(conversationId: number | null, onChange?: () => void) {
  const [state, setState] = useState<MeetingRecorderState>('idle');
  const [elapsedMs, setElapsedMs] = useState(0);
  const [level, setLevel] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [uploaded, setUploaded] = useState(0);
  const [queued, setQueued] = useState(0);
  const [meetingAudio, setMeetingAudio] = useState(false);
  const [recordingId, setRecordingId] = useState<number | null>(null);

  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamsRef = useRef<MediaStream[]>([]);
  const ctxRef = useRef<AudioContext | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const tickRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const idRef = useRef<number | null>(null);
  const segmentRef = useRef(0);
  const seqRef = useRef(0);
  const queueRef = useRef<QueuedChunk[]>([]);
  const uploadingRef = useRef(false);
  const accumulatedRef = useRef(0);
  const runningSinceRef = useRef<number | null>(null);
  const stateRef = useRef<MeetingRecorderState>('idle');

  // A recording keeps the session alive: no idle logout in the middle of a meeting (2026-12-10).
  useEffect(() => {
    if (state === 'idle') return;
    return holdSessionActivity();
  }, [state]);
  stateRef.current = state;
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const stopResolveRef = useRef<(() => void) | null>(null);

  const currentElapsed = useCallback(
    () => accumulatedRef.current + (runningSinceRef.current !== null ? Date.now() - runningSinceRef.current : 0),
    []
  );

  const release = useCallback(() => {
    if (tickRef.current) clearInterval(tickRef.current);
    tickRef.current = null;
    for (const s of streamsRef.current) s.getTracks().forEach((t) => t.stop());
    streamsRef.current = [];
    analyserRef.current = null;
    const ctx = ctxRef.current;
    ctxRef.current = null;
    if (ctx && ctx.state !== 'closed') void ctx.close().catch(() => undefined);
    recorderRef.current = null;
    setLevel(0);
  }, []);

  /* ───────────── Upload queue ───────────── */

  const pump = useCallback(async () => {
    if (uploadingRef.current) return;
    uploadingRef.current = true;
    try {
      while (queueRef.current.length > 0 && idRef.current !== null) {
        const item = queueRef.current[0];
        try {
          const res = await fetch(`/api/meeting-recordings/${idRef.current}/chunks?segment=${item.segment}&seq=${item.seq}`, {
            method: 'PUT',
            body: item.blob,
            headers: { 'Content-Type': 'application/octet-stream' },
          });
          if (res.status === 409 || res.status === 413 || res.status === 404 || res.status === 403) {
            // The server will not take more audio (finished, too long, no access): stop trying.
            const data = (await res.json().catch(() => ({}))) as { error?: string };
            queueRef.current = [];
            setError(data.error ?? 'El servidor ya no admite audio para esta grabación.');
            break;
          }
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          queueRef.current.shift();
          setUploaded((n) => n + 1);
          setNotice(null);
        } catch {
          item.tries += 1;
          setNotice('Sin conexión con SynerLink: el audio se guarda en este equipo y se envía al reconectar.');
          const wait = Math.min(30_000, 1000 * 2 ** Math.min(item.tries, 5));
          await new Promise((r) => setTimeout(r, wait));
          if (!navigator.onLine) break;
        } finally {
          setQueued(queueRef.current.length);
        }
      }
    } finally {
      uploadingRef.current = false;
    }
  }, []);

  useEffect(() => {
    const online = () => void pump();
    window.addEventListener('online', online);
    return () => window.removeEventListener('online', online);
  }, [pump]);

  const flush = useCallback(
    async (timeoutMs: number) => {
      const until = Date.now() + timeoutMs;
      while (queueRef.current.length > 0 && Date.now() < until) {
        await pump();
        if (queueRef.current.length > 0) await new Promise((r) => setTimeout(r, 500));
      }
      return queueRef.current.length === 0;
    },
    [pump]
  );

  /* ───────────── Start / resume ───────────── */

  const begin = useCallback(
    async (opts: { id: number; segment: number; mime: string; includeMeetingAudio: boolean }) => {
      const mic = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
      streamsRef.current.push(mic);
      let display: MediaStream | null = null;
      if (opts.includeMeetingAudio && navigator.mediaDevices.getDisplayMedia) {
        try {
          display = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: true });
          streamsRef.current.push(display);
          // Only the audio is kept: the video track is stopped right away.
          display.getVideoTracks().forEach((t) => t.stop());
          if (display.getAudioTracks().length === 0) {
            setNotice('No se compartió audio de la reunión: se graba solo el micrófono. Al compartir, marque la opción de compartir el audio.');
            display = null;
          }
        } catch {
          setNotice('No se compartió el audio de la reunión: se graba solo el micrófono.');
          display = null;
        }
      }
      setMeetingAudio(Boolean(display));

      const Ctor = (window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext) as typeof AudioContext;
      const ctx = new Ctor();
      ctxRef.current = ctx;
      if (ctx.state === 'suspended') await ctx.resume().catch(() => undefined);
      const dest = ctx.createMediaStreamDestination();
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 512;
      analyserRef.current = analyser;
      for (const s of [mic, display]) {
        if (!s || s.getAudioTracks().length === 0) continue;
        const src = ctx.createMediaStreamSource(new MediaStream(s.getAudioTracks()));
        src.connect(dest);
        src.connect(analyser);
      }
      // If the shared tab/screen stops (the person clicks «Dejar de compartir»), the mic keeps recording.
      display?.getAudioTracks().forEach((t) =>
        t.addEventListener('ended', () => {
          setMeetingAudio(false);
          setNotice('Se dejó de compartir el audio de la reunión: se sigue grabando el micrófono.');
        })
      );

      const recorder = new MediaRecorder(dest.stream, opts.mime ? { mimeType: opts.mime, audioBitsPerSecond: 48_000 } : { audioBitsPerSecond: 48_000 });
      recorderRef.current = recorder;
      idRef.current = opts.id;
      segmentRef.current = opts.segment;
      seqRef.current = 0;
      recorder.ondataavailable = (ev) => {
        if (!ev.data || ev.data.size === 0) return;
        queueRef.current.push({ segment: segmentRef.current, seq: seqRef.current++, blob: ev.data, tries: 0 });
        setQueued(queueRef.current.length);
        void pump();
      };
      recorder.onstop = () => {
        stopResolveRef.current?.();
        stopResolveRef.current = null;
      };
      recorder.start(CHUNK_INTERVAL_MS);
      runningSinceRef.current = Date.now();

      const buf = new Uint8Array(analyser.fftSize);
      tickRef.current = setInterval(() => {
        const ms = accumulatedRef.current + (runningSinceRef.current !== null ? Date.now() - runningSinceRef.current : 0);
        setElapsedMs(ms);
        const a = analyserRef.current;
        if (a && stateRef.current === 'recording') {
          a.getByteTimeDomainData(buf);
          let peak = 0;
          for (const v of buf) peak = Math.max(peak, Math.abs(v - 128));
          setLevel(Math.min(1, peak / 90));
        } else setLevel(0);
        if (ms >= MAX_RECORDING_MS && stateRef.current === 'recording') void stopRef.current?.('limit');
      }, LEVEL_SAMPLE_MS);
      setRecordingId(opts.id);
      setState('recording');
    },
    [pump]
  );

  const start = useCallback(
    async (opts: { title: string; includeMeetingAudio: boolean }) => {
      if (conversationId === null || stateRef.current !== 'idle') return;
      setError(null);
      setNotice(null);
      setUploaded(0);
      accumulatedRef.current = 0;
      runningSinceRef.current = null;
      setElapsedMs(0);
      if (typeof MediaRecorder === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
        setError('Este navegador no permite grabar audio. Use Chrome, Edge o Safari actualizados.');
        return;
      }
      setState('starting');
      const mime = pickMeetingMimeType(MediaRecorder.isTypeSupported?.bind(MediaRecorder));
      let id: number | null = null;
      try {
        const res = await fetch('/api/meeting-recordings', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ conversationId, title: opts.title, mimeType: mime || 'audio/webm', withMeetingAudio: opts.includeMeetingAudio }),
        });
        const data = await jsonOrError(res);
        const rec = data.recording as { id: number; title: string };
        id = rec.id;
        writePending({ id, conversationId, title: rec.title, savedAt: Date.now() }, conversationId);
        await begin({ id, segment: 0, mime, includeMeetingAudio: opts.includeMeetingAudio });
        onChangeRef.current?.();
      } catch (e) {
        release();
        setState('idle');
        setError(captureErrorMessage(e));
        if (id !== null) {
          // Nothing recorded: cancel the empty row.
          void fetch(`/api/meeting-recordings/${id}`, { method: 'DELETE' }).catch(() => undefined);
          writePending(null, conversationId);
        }
      }
    },
    [begin, conversationId, release]
  );

  /** Continue a recording interrupted by a reload (new segment). */
  const resume = useCallback(
    async (pending: PendingRecording, includeMeetingAudio: boolean) => {
      if (conversationId === null || stateRef.current !== 'idle') return;
      setError(null);
      setState('starting');
      try {
        const data = await jsonOrError(await fetch(`/api/meeting-recordings/${pending.id}/resume`, { method: 'POST' }));
        const rec = data.recording as { durationMs: number | null; startedAt: string };
        accumulatedRef.current = Math.max(0, Date.now() - new Date(rec.startedAt).getTime());
        const mime = pickMeetingMimeType(MediaRecorder.isTypeSupported?.bind(MediaRecorder));
        await begin({ id: pending.id, segment: Number(data.segment) || 0, mime, includeMeetingAudio });
      } catch (e) {
        release();
        setState('idle');
        setError(captureErrorMessage(e));
        writePending(null, conversationId);
      }
    },
    [begin, conversationId, release]
  );

  /** Finish an interrupted recording without continuing: transcribe what was uploaded. */
  const finishPending = useCallback(
    async (pending: PendingRecording) => {
      if (conversationId === null) return;
      try {
        await jsonOrError(await fetch(`/api/meeting-recordings/${pending.id}/finish`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' }));
      } catch (e) {
        setError(captureErrorMessage(e));
      }
      writePending(null, conversationId);
      onChangeRef.current?.();
    },
    [conversationId]
  );

  const pause = useCallback(() => {
    const r = recorderRef.current;
    if (!r || r.state !== 'recording') return;
    r.pause();
    if (runningSinceRef.current !== null) accumulatedRef.current += Date.now() - runningSinceRef.current;
    runningSinceRef.current = null;
    setState('paused');
  }, []);

  const resumePaused = useCallback(() => {
    const r = recorderRef.current;
    if (!r || r.state !== 'paused') return;
    r.resume();
    runningSinceRef.current = Date.now();
    setState('recording');
  }, []);

  const stop = useCallback(
    async (reason: 'user' | 'limit' | 'unmount' = 'user') => {
      const r = recorderRef.current;
      const id = idRef.current;
      if (!r || id === null || stateRef.current === 'stopping') return;
      setState('stopping');
      const durationMs = currentElapsed();
      if (runningSinceRef.current !== null) accumulatedRef.current += Date.now() - runningSinceRef.current;
      runningSinceRef.current = null;
      await new Promise<void>((resolve) => {
        stopResolveRef.current = resolve;
        try {
          if (r.state !== 'inactive') r.stop();
          else resolve();
        } catch {
          resolve();
        }
        setTimeout(resolve, 3000);
      });
      release();
      if (reason === 'unmount') {
        // Leaving the thread: send what is queued without waiting and close it (keepalive).
        for (const q of queueRef.current) {
          void fetch(`/api/meeting-recordings/${id}/chunks?segment=${q.segment}&seq=${q.seq}`, { method: 'PUT', body: q.blob, keepalive: q.blob.size < 60_000 }).catch(() => undefined);
        }
        return;
      }
      const flushed = await flush(90_000);
      if (!flushed) {
        setError('No se pudo enviar todo el audio. Se transcribirá lo que alcanzó a llegar; si recupera la conexión, el resto se envía antes de cerrar.');
      }
      try {
        await jsonOrError(
          await fetch(`/api/meeting-recordings/${id}/finish`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ durationMs }),
          })
        );
        if (reason === 'limit') setNotice('La grabación llegó al máximo de 3 horas y se detuvo sola.');
      } catch (e) {
        setError(captureErrorMessage(e));
      }
      if (conversationId !== null) writePending(null, conversationId);
      idRef.current = null;
      queueRef.current = [];
      setQueued(0);
      setRecordingId(null);
      setState('idle');
      onChangeRef.current?.();
    },
    [conversationId, currentElapsed, flush, release]
  );
  const stopRef = useRef(stop);
  stopRef.current = stop;

  const cancel = useCallback(async () => {
    const id = idRef.current;
    const r = recorderRef.current;
    if (r) {
      r.ondataavailable = null;
      try {
        if (r.state !== 'inactive') r.stop();
      } catch {
        /* already stopped */
      }
    }
    release();
    queueRef.current = [];
    setQueued(0);
    if (id !== null) await fetch(`/api/meeting-recordings/${id}`, { method: 'DELETE' }).catch(() => undefined);
    if (conversationId !== null) writePending(null, conversationId);
    idRef.current = null;
    setRecordingId(null);
    setState('idle');
    onChangeRef.current?.();
  }, [conversationId, release]);

  // Warn before closing the tab while recording; stop (keeping what was uploaded) on unmount.
  useEffect(() => {
    if (state !== 'recording' && state !== 'paused' && state !== 'stopping') return;
    const before = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', before);
    return () => window.removeEventListener('beforeunload', before);
  }, [state]);

  useEffect(
    () => () => {
      if (recorderRef.current && (stateRef.current === 'recording' || stateRef.current === 'paused')) {
        void stopRef.current('unmount');
      } else release();
    },
    [release]
  );

  return {
    state,
    elapsedMs,
    level,
    error,
    notice,
    uploaded,
    queued,
    meetingAudio,
    recordingId,
    start,
    resume,
    finishPending,
    pause,
    resumePaused,
    stop,
    cancel,
    clearError: () => setError(null),
  };
}
