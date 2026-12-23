/**
 * «Grabar reunión» (meeting recorder) — PURE rules, shared by the browser and the server.
 *
 * Approved by Nicolás Rivera on 2026-12-03 (SynerLink prod conv 1 msg 45989): «de una», Whisper
 * self-hosted, no Deepgram. The audio never leaves the company:
 *
 *   browser (MediaRecorder, ~30 s chunks) → SynerLink API (chunks on the server disk)
 *   → pull worker on a fleet Mac (whisperkit / whisper.cpp) → transcript back to SynerLink
 *   → SynerLink hands the transcript to the thread's agent, which writes the summary in the thread.
 *
 * Nothing here imports server code: the recorder panel imports the constants and labels.
 */

export const MEETING_STATUSES = ['recording', 'pending', 'transcribing', 'ready', 'error', 'canceled'] as const;
export type MeetingStatus = (typeof MEETING_STATUSES)[number];

export function isMeetingStatus(value: unknown): value is MeetingStatus {
  return typeof value === 'string' && (MEETING_STATUSES as readonly string[]).includes(value);
}

/** UI labels (Spanish, formal). */
export const MEETING_STATUS_LABELS: Readonly<Record<MeetingStatus, string>> = {
  recording: 'Grabando',
  pending: 'Pendiente de transcribir',
  transcribing: 'Transcribiendo',
  ready: 'Listo',
  error: 'Error',
  canceled: 'Cancelada',
};

/** A chunk is uploaded every CHUNK_INTERVAL_MS (a closed tab loses at most this much audio). */
export const CHUNK_INTERVAL_MS = 30_000;
/** Hard limit of one recording. */
export const MAX_RECORDING_MS = 3 * 60 * 60 * 1000;
/** Max bytes of one chunk (30 s of opus is ~100-200 KB; mp4/aac on Safari is larger). */
export const MAX_CHUNK_BYTES = 8 * 1024 * 1024;
/** Max total bytes of one recording (3 h at 128 kbps ≈ 173 MB; well above opus). */
export const MAX_RECORDING_BYTES = 400 * 1024 * 1024;
/** Max segments (MediaRecorder restarts after a reload) and chunks per segment. */
export const MAX_SEGMENTS = 50;
export const MAX_CHUNKS_PER_SEGMENT = Math.ceil(MAX_RECORDING_MS / CHUNK_INTERVAL_MS) + 20;
export const MAX_TITLE_CHARS = 200;
/** A «recording» without chunks for this long is considered abandoned (closed tab, crash). */
export const ABANDONED_AFTER_MS = 15 * 60 * 1000;
/** A job claimed by a worker that did not answer for this long goes back to the queue. */
export const JOB_LEASE_MS = 45 * 60 * 1000;
/** Attempts before a job stays in «error». */
export const MAX_JOB_ATTEMPTS = 3;
/** Max transcript characters accepted from the worker. */
export const MAX_TRANSCRIPT_CHARS = 1_000_000;
/** Max simultaneous recordings in «recording» per person (one meeting at a time, plus a stale one). */
export const MAX_ACTIVE_PER_USER = 2;
/** The retention job of the server deletes the audio files this many days after the last chunk. */
export const AUDIO_RETENTION_DAYS = 30;

/**
 * Recorded time, from what the server has: chunks of ~30 s. It never counts the time a page was closed or
 * the microphone was lost, which the wall clock does.
 */
export function estimateRecordedMs(r: { chunk_count: number; started_at: Date; last_chunk_at: Date | null }, now: Date): number {
  const wall = Math.max(0, (r.last_chunk_at ?? now).getTime() - r.started_at.getTime() + CHUNK_INTERVAL_MS);
  return Math.min(MAX_RECORDING_MS, wall, r.chunk_count * CHUNK_INTERVAL_MS);
}

/* ───────────────────────────── Recordings without sound ───────────────────────────── */

export const SILENT_RECORDING_ERROR = 'No se captó sonido en la grabación. No se generó transcripción ni resumen.';

/** What Whisper invents, over and over, when it gets silence. */
const SILENCE_PHRASES = new Set(['', 'gracias', 'muchas gracias', 'gracias por ver el video', 'gracias por ver', 'suscribete', 'subtitulos realizados por la comunidad de amara org', 'subtitulos por la comunidad de amara org']);

/** A transcript that is only silence: empty, or nothing but the phrases Whisper repeats on silence. */
export function isSilentTranscript(text: string, segments: TranscriptSegment[]): boolean {
  if (segments.length === 0) return text.trim() === '';
  if (segments.length < 3) return false;
  return segments.every((s) =>
    SILENCE_PHRASES.has(
      s.text
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase()
        .replace(/[^a-z ]+/g, ' ')
        .replace(/ +/g, ' ')
        .trim()
    )
  );
}

/** Notice left in the conversation instead of the transcript. The assistant is not asked for anything. */
export function silentRecordingNotice(title: string, durationMs: number | null): string {
  return (
    `🔇 **No se captó sonido en la grabación ${title}**${durationMs !== null ? ` (${formatElapsed(durationMs)})` : ''}. ` +
    'Por eso no hay transcripción y no se pidió el resumen al asistente. ' +
    'Antes de grabar de nuevo, revise que el micrófono correcto esté seleccionado y sin silenciar y, si incluye el audio de la reunión, que haya compartido la pestaña con audio.'
  );
}

/** Why a meeting cannot be deleted right now (null = it can). Shared by the server and the list. */
export function deleteBlockedReason(status: MeetingStatus): string | null {
  if (status === 'recording') return 'No se puede borrar mientras se está grabando. Primero detenga la grabación.';
  if (status === 'pending' || status === 'transcribing') return 'No se puede borrar mientras se transcribe. Espere a que termine.';
  return null;
}

/** MediaRecorder formats, in order of preference: opus/webm is the smallest; Safari only does mp4. */
export const MEETING_RECORDER_MIME_CANDIDATES: readonly string[] = [
  'audio/webm;codecs=opus',
  'audio/webm',
  'audio/mp4;codecs=mp4a.40.2',
  'audio/mp4',
];

export function pickMeetingMimeType(isTypeSupported: ((type: string) => boolean) | undefined): string {
  if (!isTypeSupported) return '';
  for (const candidate of MEETING_RECORDER_MIME_CANDIDATES) {
    try {
      if (isTypeSupported(candidate)) return candidate;
    } catch {
      /* some browsers throw on unknown types */
    }
  }
  return '';
}

/** Normalizes the mime type the browser declares: only audio/webm or audio/mp4 are accepted. */
export function normalizeMeetingMime(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const value = raw.trim().toLowerCase();
  if (value.length > 100) return null;
  if (value.startsWith('audio/webm') || value.startsWith('video/webm')) return 'audio/webm';
  if (value.startsWith('audio/mp4') || value.startsWith('video/mp4')) return 'audio/mp4';
  return null;
}

export function extensionForMeetingMime(mime: string): 'webm' | 'm4a' {
  return mime.startsWith('audio/mp4') ? 'm4a' : 'webm';
}

export function normalizeMeetingTitle(raw: unknown, now: Date = new Date()): string {
  const text = typeof raw === 'string' ? raw.replace(/\s+/g, ' ').trim() : '';
  if (text) return text.slice(0, MAX_TITLE_CHARS);
  return `Reunión del ${formatBogotaDateTime(now)}`;
}

/** «3 de diciembre de 2026, 4:52 p. m.» in Bogotá time. */
export function formatBogotaDateTime(date: Date): string {
  return new Intl.DateTimeFormat('es-CO', {
    timeZone: 'America/Bogota',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  }).format(date);
}

/** 00:00 / 1:02:03 */
export function formatElapsed(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const mm = String(m).padStart(2, '0');
  const ss = String(s).padStart(2, '0');
  return h > 0 ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
}

/** Parses a non-negative integer query parameter within [0, max]. */
export function parseIndex(raw: string | null | undefined, max: number): number | null {
  if (raw === null || raw === undefined || !/^\d{1,6}$/.test(raw)) return null;
  const n = Number(raw);
  return n <= max ? n : null;
}

/* ───────────────────────────── Transcript ───────────────────────────── */

export interface TranscriptSegment {
  /** Seconds from the start of the recording. */
  start: number;
  end: number;
  text: string;
}

/** Validates the segments the worker sends (drops anything malformed). */
export function sanitizeSegments(raw: unknown, maxSegments = 20_000): TranscriptSegment[] {
  if (!Array.isArray(raw)) return [];
  const out: TranscriptSegment[] = [];
  for (const item of raw.slice(0, maxSegments)) {
    if (!item || typeof item !== 'object') continue;
    const { start, end, text } = item as Record<string, unknown>;
    if (typeof text !== 'string' || !text.trim()) continue;
    const s = Number(start);
    const e = Number(end);
    if (!Number.isFinite(s) || !Number.isFinite(e) || s < 0 || e < s) continue;
    out.push({ start: Math.round(s * 100) / 100, end: Math.round(e * 100) / 100, text: text.replace(/\s+/g, ' ').trim().slice(0, 4000) });
  }
  return out;
}

/** [mm:ss] or [h:mm:ss] */
export function formatTimestamp(seconds: number): string {
  return formatElapsed(seconds * 1000);
}

/** Transcript as readable lines with timestamps (or the plain text when there are no segments). */
export function transcriptLines(text: string, segments: TranscriptSegment[]): string {
  if (segments.length === 0) return text.trim();
  return segments.map((s) => `[${formatTimestamp(s.start)}] ${s.text}`).join('\n');
}

export interface TranscriptDocInput {
  title: string;
  startedAt: Date;
  durationMs: number | null;
  recordedBy: string;
  model: string | null;
  text: string;
  segments: TranscriptSegment[];
}

/** Markdown file with the full transcript (attached to the message for the agent and the people). */
export function buildTranscriptMarkdown(input: TranscriptDocInput): string {
  const lines = [
    `# Transcripción: ${input.title}`,
    '',
    `- Fecha: ${formatBogotaDateTime(input.startedAt)}`,
    `- Duración: ${input.durationMs !== null ? formatElapsed(input.durationMs) : 'sin dato'}`,
    `- Grabada por: ${input.recordedBy}`,
    `- Transcripción automática (Whisper, en servidores de la compañía)${input.model ? `: ${input.model}` : ''}`,
    '',
    '## Texto',
    '',
    transcriptLines(input.text, input.segments),
    '',
  ];
  return lines.join('\n');
}

export function transcriptFileName(title: string, startedAt: Date): string {
  const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Bogota', year: 'numeric', month: '2-digit', day: '2-digit' }).format(startedAt);
  const slug =
    title
      .normalize('NFD')
      .replace(/[̀-ͯ]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 60) || 'reunion';
  return `transcripcion-${day}-${slug}.md`;
}

/**
 * Message the recording owner leaves in the thread for the agent. The agent writes the summary as its
 * normal reply (no model is called by SynerLink). The transcript goes inline when it fits in the
 * message limit; the full transcript always travels as the attached .md file.
 */
export function buildSummaryRequest(input: {
  title: string;
  startedAt: Date;
  durationMs: number | null;
  transcript: string;
  maxChars: number;
  hasAttachment: boolean;
  inProject: boolean;
}): { body: string; truncated: boolean } {
  const head = [
    `🎙️ **Transcripción de la reunión: ${input.title}**`,
    `${formatBogotaDateTime(input.startedAt)} · duración ${input.durationMs !== null ? formatElapsed(input.durationMs) : 'sin dato'} · transcrita con Whisper en servidores de la compañía.`,
    '',
    'Por favor, con base en la transcripción, entregue:',
    '1. **Resumen** breve de la reunión.',
    '2. **Decisiones** tomadas.',
    '3. **Compromisos**: tarea, responsable y fecha cuando se mencionen.',
    input.inProject ? '4. Si aplica, proponga las tareas del proyecto para los compromisos.' : '',
    '',
    input.hasAttachment ? 'La transcripción completa va en el archivo adjunto.' : '',
    '',
    '---',
    '',
  ]
    .filter((l, i, arr) => !(l === '' && arr[i - 1] === ''))
    .join('\n');
  const room = input.maxChars - head.length - 80;
  const transcript = input.transcript.trim();
  if (transcript.length <= room) return { body: `${head}${transcript}`, truncated: false };
  const cut = Math.max(0, room);
  const note = input.hasAttachment ? '\n\n[…] (continúa en el archivo adjunto)' : '\n\n[…] (transcripción recortada)';
  return { body: `${head}${transcript.slice(0, cut)}${note}`, truncated: true };
}

/* ───────────────────────────── Jobs ───────────────────────────── */

/** Can the owner still upload chunks to this recording? */
export function acceptsChunks(status: MeetingStatus): boolean {
  return status === 'recording';
}

/** A job the worker may take: pending, or transcribing with an expired lease. */
export function isClaimable(job: { status: MeetingStatus; claimed_at: Date | null; attempts: number }, now: Date): boolean {
  if (job.attempts >= MAX_JOB_ATTEMPTS) return false;
  if (job.status === 'pending') return true;
  if (job.status === 'transcribing') return !job.claimed_at || now.getTime() - job.claimed_at.getTime() > JOB_LEASE_MS;
  return false;
}

/** Segment layout for the worker: segments in order, each with its chunk count and bytes. */
export function segmentLayout(chunks: { segment: number; seq: number; size_bytes: number }[]): { segment: number; chunks: number; bytes: number }[] {
  const map = new Map<number, { segment: number; chunks: number; bytes: number }>();
  for (const c of chunks) {
    const s = map.get(c.segment) ?? { segment: c.segment, chunks: 0, bytes: 0 };
    s.chunks += 1;
    s.bytes += c.size_bytes;
    map.set(c.segment, s);
  }
  return [...map.values()].sort((a, b) => a.segment - b.segment);
}

/** Owner-facing recording DTO. */
export interface MeetingRecordingDto {
  id: number;
  title: string;
  status: MeetingStatus;
  statusLabel: string;
  startedAt: string;
  endedAt: string | null;
  durationMs: number | null;
  chunkCount: number;
  totalBytes: number;
  withMeetingAudio: boolean;
  error: string | null;
  mine: boolean;
  /** The current person removed it from the pinned area of the chat (it stays in the meetings list). */
  dismissed: boolean;
  summaryPosted: boolean;
  idMessageSummary: number | null;
  transcript: { text: string; segments: TranscriptSegment[]; model: string | null } | null;
}
