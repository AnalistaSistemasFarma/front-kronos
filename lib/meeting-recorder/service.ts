import 'server-only';
import { prisma } from '../prisma';
import { guardConversation, guardConversationForUser, type ChatSessionUser, type ConversationGuard } from '../chat/http';
import { publicarMensajeDePersona, type ConversationGuardOk } from '../chat/publicar-mensaje';
import { uploadChatAttachments, type UploadedChatAttachment } from '../chat/attachmentStorage';
import { MAX_USER_MESSAGE_CHARS } from '../chat/constants';
import { deleteRecordingAudio, writeChunk } from './storage';
import {
  ABANDONED_AFTER_MS,
  JOB_LEASE_MS,
  MAX_ACTIVE_PER_USER,
  MAX_CHUNKS_PER_SEGMENT,
  MAX_JOB_ATTEMPTS,
  MAX_RECORDING_BYTES,
  MAX_RECORDING_MS,
  MAX_SEGMENTS,
  MAX_TRANSCRIPT_CHARS,
  MEETING_STATUS_LABELS,
  acceptsChunks,
  buildSummaryRequest,
  buildTranscriptMarkdown,
  deleteBlockedReason,
  estimateRecordedMs,
  isMeetingStatus,
  SILENT_RECORDING_ERROR,
  segmentLayout,
  silentRecordingNotice,
  transcriptFileName,
  transcriptLines,
  type MeetingRecordingDto,
  type MeetingStatus,
  type TranscriptSegment,
} from './rules';
import { brandText } from '../brand/config';

/**
 * «Grabar reunión» — server side (2026-12-03). Pure rules in ./rules.ts, disk in ./storage.ts.
 *
 * ACCESS: every browser route goes through the chat gate (guardConversation: session + membership +
 * current permission on the agent / project). Only DIRECT agent threads and PROJECT threads can record
 * (the transcript is handed to an agent). Only the person who recorded can upload, stop, cancel or
 * delete. Anyone with access can remove a finished meeting from the pinned area of THEIR OWN chat.
 *
 * SUMMARY PATH (simplest robust option; SynerLink never calls a model): when the worker returns the
 * transcript, SynerLink publishes a message IN THE THREAD AS THE PERSON WHO RECORDED (after checking
 * that person still has access) with the request «resumen, decisiones, compromisos» + the transcript
 * (inline when it fits, full .md attached). The thread's agent picks it up through its normal inbox /
 * project bridge and answers in the thread. In a project the agent can propose tasks with its existing
 * project tools (the task proposal tool).
 */

export class MeetingRecorderError extends Error {
  constructor(message: string, public status: number) {
    super(message);
  }
}

type GuardOk = Exclude<ConversationGuard, { response: unknown }>;

function tableMissing(error: unknown): boolean {
  const e = error as { code?: string; message?: string } | null;
  return e?.code === 'P2021' || /Invalid object name 'dbo\.meeting_/i.test(String(e?.message ?? ''));
}

/** Prisma error when the manual SQL was not run yet → a clear 503. */
export function wrapDbError(error: unknown): never {
  if (tableMissing(error)) {
    throw new MeetingRecorderError('La grabación de reuniones todavía no está habilitada en esta base (falta el script SQL).', 503);
  }
  throw error;
}

/** Gate of a thread that can record: direct agent thread or writable project thread. */
export function assertRecordableThread(guard: GuardOk): asserts guard is Extract<GuardOk, { kind: 'direct' | 'project' }> {
  if (guard.kind !== 'direct' && guard.kind !== 'project') {
    throw new MeetingRecorderError('La grabación de reuniones está disponible en las conversaciones con un asistente y en los proyectos.', 400);
  }
  if (guard.kind === 'project' && !guard.projectWritable.ok) {
    throw new MeetingRecorderError(guard.projectWritable.motivo, 403);
  }
}

export async function gateThread(rawConversationId: string): Promise<{ response: Response } | { guard: GuardOk }> {
  const guard = await guardConversation(rawConversationId);
  if ('response' in guard) return { response: guard.response };
  return { guard };
}

type RecordingRow = NonNullable<Awaited<ReturnType<typeof prisma.meetingRecording.findUnique>>>;

/** Loads a recording and re-checks the session user's access to its thread (anti-IDOR: 404 otherwise). */
export async function loadRecordingForUser(
  user: ChatSessionUser,
  idRecording: number,
  options: { ownerOnly?: boolean } = {}
): Promise<{ recording: RecordingRow; guard: GuardOk }> {
  if (!Number.isInteger(idRecording) || idRecording <= 0) throw new MeetingRecorderError('Grabación no encontrada.', 404);
  const recording = await prisma.meetingRecording.findUnique({ where: { id_recording: idRecording } }).catch(wrapDbError);
  if (!recording || recording.deleted_at) throw new MeetingRecorderError('Grabación no encontrada.', 404);
  const guard = await guardConversationForUser(user, recording.id_conversation);
  if ('response' in guard) throw new MeetingRecorderError('Grabación no encontrada.', 404);
  if (options.ownerOnly && recording.id_user !== user.id) throw new MeetingRecorderError('Solo quien grabó la reunión puede hacer esto.', 403);
  return { recording, guard };
}

export async function createRecording(
  guard: GuardOk,
  input: { title: string; mimeType: string; withMeetingAudio: boolean }
): Promise<RecordingRow> {
  assertRecordableThread(guard);
  const active = await prisma.meetingRecording
    .count({ where: { id_user: guard.user.id, status: 'recording' } })
    .catch(wrapDbError);
  if (active >= MAX_ACTIVE_PER_USER) {
    // Close the stale ones first (closed tab): they go to the queue with what was uploaded.
    await sweepAbandoned(new Date());
    const still = await prisma.meetingRecording.count({ where: { id_user: guard.user.id, status: 'recording' } });
    if (still >= MAX_ACTIVE_PER_USER) {
      throw new MeetingRecorderError('Ya tiene una grabación en curso. Deténgala antes de empezar otra.', 409);
    }
  }
  return prisma.meetingRecording.create({
    data: {
      id_conversation: guard.conversationId,
      id_project: guard.kind === 'project' ? guard.idProject : null,
      id_user: guard.user.id,
      title: input.title,
      mime_type: input.mimeType,
      with_meeting_audio: input.withMeetingAudio,
      status: 'recording',
    },
  });
}

export async function appendChunk(recording: RecordingRow, segment: number, seq: number, bytes: Uint8Array, now: Date = new Date()): Promise<{ duplicate: boolean }> {
  if (!isMeetingStatus(recording.status) || !acceptsChunks(recording.status)) {
    throw new MeetingRecorderError('La grabación ya terminó: no admite más audio.', 409);
  }
  if (segment >= MAX_SEGMENTS || seq >= MAX_CHUNKS_PER_SEGMENT) throw new MeetingRecorderError('Fragmento fuera de rango.', 400);
  if (now.getTime() - recording.started_at.getTime() > MAX_RECORDING_MS + 10 * 60 * 1000) {
    throw new MeetingRecorderError('La grabación superó la duración máxima (3 horas).', 409);
  }
  if (Number(recording.total_bytes) + bytes.byteLength > MAX_RECORDING_BYTES) {
    throw new MeetingRecorderError('La grabación superó el tamaño máximo permitido.', 413);
  }
  const existing = await prisma.meetingRecordingChunk.findUnique({
    where: { id_recording_segment_seq: { id_recording: recording.id_recording, segment, seq } },
    select: { id_chunk: true },
  });
  // Retry of a chunk already stored (network cut after the server wrote it): idempotent.
  if (existing) return { duplicate: true };
  await writeChunk(recording.id_recording, segment, seq, bytes);
  try {
    await prisma.$transaction([
      prisma.meetingRecordingChunk.create({ data: { id_recording: recording.id_recording, segment, seq, size_bytes: bytes.byteLength } }),
      prisma.meetingRecording.update({
        where: { id_recording: recording.id_recording },
        data: { chunk_count: { increment: 1 }, total_bytes: { increment: bytes.byteLength }, last_chunk_at: now },
      }),
    ]);
  } catch (error) {
    const code = (error as { code?: string } | null)?.code;
    if (code === 'P2002') return { duplicate: true };
    throw error;
  }
  return { duplicate: false };
}

/**
 * Sign of life of a live recording that uploads nothing for a while (paused, or recovering the
 * microphone): without it sweepAbandoned would close it after ABANDONED_AFTER_MS.
 */
export async function keepRecordingAlive(recording: RecordingRow, now: Date = new Date()): Promise<boolean> {
  const done = await prisma.meetingRecording.updateMany({
    where: { id_recording: recording.id_recording, status: 'recording' },
    data: { last_chunk_at: now },
  });
  return done.count === 1;
}

/** Next segment for a resumed recording (a new MediaRecorder after a reload). */
export async function nextSegment(idRecording: number): Promise<number> {
  const last = await prisma.meetingRecordingChunk.findFirst({
    where: { id_recording: idRecording },
    orderBy: { segment: 'desc' },
    select: { segment: true },
  });
  return last ? last.segment + 1 : 0;
}

export async function finishRecording(recording: RecordingRow, durationMs: number | null, now: Date = new Date()): Promise<RecordingRow> {
  if (recording.status !== 'recording') return recording;
  if (recording.chunk_count === 0) {
    return prisma.meetingRecording.update({
      where: { id_recording: recording.id_recording },
      data: { status: 'canceled', ended_at: now, error: 'La grabación no alcanzó a guardar audio.' },
    });
  }
  const elapsed = now.getTime() - recording.started_at.getTime();
  const duration = durationMs !== null && durationMs > 0 ? Math.min(durationMs, elapsed + 60_000, MAX_RECORDING_MS) : Math.min(elapsed, estimateRecordedMs(recording, now));
  return prisma.meetingRecording.update({
    where: { id_recording: recording.id_recording },
    data: { status: 'pending', ended_at: now, duration_ms: Math.round(duration) },
  });
}

export async function cancelRecording(recording: RecordingRow, now: Date = new Date()): Promise<RecordingRow> {
  if (recording.status === 'transcribing') throw new MeetingRecorderError('La transcripción ya está en curso.', 409);
  await deleteRecordingAudio(recording.id_recording).catch(() => undefined);
  return prisma.meetingRecording.update({
    where: { id_recording: recording.id_recording },
    data: { status: 'canceled', ended_at: recording.ended_at ?? now, audio_deleted_at: now },
  });
}

/**
 * «Borrar» (owner only; the route checks it). A live recording is discarded as before; a finished one is
 * hidden for everyone (soft delete): the transcript row stays for the record and the audio files go with
 * the retention job. A meeting being transcribed cannot be deleted.
 */
export async function deleteRecording(recording: RecordingRow, userId: string, now: Date = new Date()): Promise<RecordingRow> {
  if (recording.status === 'recording') return cancelRecording(recording, now);
  if (recording.status === 'canceled') return recording;
  const blocked = isMeetingStatus(recording.status) ? deleteBlockedReason(recording.status) : null;
  if (blocked) throw new MeetingRecorderError(blocked, 409);
  const data = { status: 'canceled', deleted_at: now, deleted_by: userId };
  const done = await prisma.meetingRecording.updateMany({
    where: { id_recording: recording.id_recording, status: { in: ['ready', 'error'] }, deleted_at: null },
    data,
  });
  if (done.count !== 1) throw new MeetingRecorderError('La reunión cambió de estado. Actualice la lista e intente de nuevo.', 409);
  return { ...recording, ...data };
}

/** «Quitar del chat» / «Mostrar en el chat»: only for this person. A live recording always stays visible. */
export async function setRecordingDismissed(recording: RecordingRow, userId: string, dismissed: boolean): Promise<void> {
  const key = { id_recording: recording.id_recording, id_user: userId };
  if (!dismissed) {
    await prisma.meetingRecordingDismissal.deleteMany({ where: key });
    return;
  }
  if (recording.status === 'recording') {
    throw new MeetingRecorderError('Una grabación en curso siempre queda visible.', 409);
  }
  try {
    await prisma.meetingRecordingDismissal.create({ data: key });
  } catch (error) {
    // Already removed (double tap or another device).
    if ((error as { code?: string } | null)?.code !== 'P2002') throw error;
  }
}

/**
 * Lazy housekeeping (no cron; runs on each worker poll): a «recording» without new chunks for
 * ABANDONED_AFTER_MS (closed tab, dead laptop) goes to the transcription queue with what was
 * uploaded; one without any chunk is canceled.
 */
export async function sweepAbandoned(now: Date = new Date()): Promise<number> {
  const limit = new Date(now.getTime() - ABANDONED_AFTER_MS);
  const stale = await prisma.meetingRecording.findMany({
    where: { status: 'recording', OR: [{ last_chunk_at: { lt: limit } }, { last_chunk_at: null, started_at: { lt: limit } }] },
    select: { id_recording: true, chunk_count: true, started_at: true, last_chunk_at: true },
    take: 50,
  });
  for (const r of stale) {
    const end = r.last_chunk_at ?? now;
    await prisma.meetingRecording.updateMany({
      where: { id_recording: r.id_recording, status: 'recording' },
      data:
        r.chunk_count > 0
          ? {
              status: 'pending',
              ended_at: end,
              duration_ms: estimateRecordedMs(r, now),
              error: null,
            }
          : { status: 'canceled', ended_at: now, error: 'La grabación se interrumpió sin audio guardado.' },
    });
  }
  return stale.length;
}

/* ───────────────────────────── Listing ───────────────────────────── */

export function parseSegments(raw: string | null): TranscriptSegment[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as TranscriptSegment[]) : [];
  } catch {
    return [];
  }
}

function toDto(
  r: RecordingRow & { transcript?: { text: string; segments_json: string | null; model: string | null } | null; dismissals?: unknown[] },
  userId: string,
  withTranscript: boolean
): MeetingRecordingDto {
  const status: MeetingStatus = isMeetingStatus(r.status) ? r.status : 'error';
  return {
    id: r.id_recording,
    title: r.title,
    status,
    statusLabel: MEETING_STATUS_LABELS[status],
    startedAt: r.started_at.toISOString(),
    endedAt: r.ended_at ? r.ended_at.toISOString() : null,
    durationMs: r.duration_ms,
    chunkCount: r.chunk_count,
    totalBytes: Number(r.total_bytes),
    withMeetingAudio: r.with_meeting_audio,
    error: r.error,
    mine: r.id_user === userId,
    // A live recording is never hidden: people must know they are being recorded.
    dismissed: status !== 'recording' && (r.dismissals?.length ?? 0) > 0,
    summaryPosted: r.summary_posted_at !== null,
    idMessageSummary: r.id_message_summary,
    transcript:
      withTranscript && r.transcript
        ? { text: r.transcript.text, segments: parseSegments(r.transcript.segments_json), model: r.transcript.model }
        : null,
  };
}

export async function listRecordings(guard: GuardOk, take = 50): Promise<MeetingRecordingDto[]> {
  const rows = await prisma.meetingRecording
    .findMany({
      where: { id_conversation: guard.conversationId, status: { not: 'canceled' } },
      orderBy: { id_recording: 'desc' },
      take,
      include: { dismissals: { where: { id_user: guard.user.id }, select: { id_user: true } } },
    })
    .catch(wrapDbError);
  return rows.map((r) => toDto(r, guard.user.id, false));
}

export async function recordingDetail(recording: RecordingRow, userId: string): Promise<MeetingRecordingDto> {
  const transcript = await prisma.meetingTranscript.findUnique({
    where: { id_recording: recording.id_recording },
    select: { text: true, segments_json: true, model: true },
  });
  return toDto({ ...recording, transcript }, userId, true);
}

export function dtoOf(recording: RecordingRow, userId: string): MeetingRecordingDto {
  return toDto(recording, userId, false);
}

/* ───────────────────────────── Worker (pull) ───────────────────────────── */

export interface ClaimedJob {
  id: number;
  mimeType: string;
  durationMs: number | null;
  language: 'es';
  segments: { segment: number; chunks: number; bytes: number }[];
}

/** Takes the oldest claimable job (optimistic lock on status + claimed_at). */
export async function claimNextJob(workerId: string, now: Date = new Date()): Promise<ClaimedJob | null> {
  await sweepAbandoned(now);
  const leaseLimit = new Date(now.getTime() - JOB_LEASE_MS);
  // Expired leases that used every attempt end in «error».
  await prisma.meetingRecording.updateMany({
    where: { status: 'transcribing', claimed_at: { lt: leaseLimit }, attempts: { gte: MAX_JOB_ATTEMPTS } },
    data: { status: 'error', error: 'La transcripción no terminó después de varios intentos.' },
  });
  const candidates = await prisma.meetingRecording.findMany({
    where: {
      attempts: { lt: MAX_JOB_ATTEMPTS },
      OR: [{ status: 'pending' }, { status: 'transcribing', claimed_at: { lt: leaseLimit } }],
    },
    orderBy: { id_recording: 'asc' },
    take: 5,
    select: { id_recording: true, status: true, claimed_at: true },
  });
  for (const c of candidates) {
    const taken = await prisma.meetingRecording.updateMany({
      where: { id_recording: c.id_recording, status: c.status, claimed_at: c.claimed_at },
      data: { status: 'transcribing', worker_id: workerId.slice(0, 100), claimed_at: now, attempts: { increment: 1 }, error: null },
    });
    if (taken.count !== 1) continue;
    const rec = await prisma.meetingRecording.findUnique({ where: { id_recording: c.id_recording } });
    if (!rec) continue;
    const chunks = await prisma.meetingRecordingChunk.findMany({
      where: { id_recording: rec.id_recording },
      select: { segment: true, seq: true, size_bytes: true },
    });
    return { id: rec.id_recording, mimeType: rec.mime_type, durationMs: rec.duration_ms, language: 'es', segments: segmentLayout(chunks) };
  }
  return null;
}

async function claimedBy(idRecording: number, workerId: string): Promise<RecordingRow> {
  const rec = await prisma.meetingRecording.findUnique({ where: { id_recording: idRecording } });
  if (!rec || rec.status !== 'transcribing' || rec.worker_id !== workerId.slice(0, 100)) {
    throw new MeetingRecorderError('El trabajo no está asignado a este transcriptor.', 409);
  }
  return rec;
}

export async function assertJobOfWorker(idRecording: number, workerId: string): Promise<void> {
  await claimedBy(idRecording, workerId);
}

export async function completeJob(
  idRecording: number,
  workerId: string,
  result: { text: string; segments: TranscriptSegment[]; model: string | null; processingMs: number | null; language: string },
  now: Date = new Date()
): Promise<void> {
  await claimedBy(idRecording, workerId);
  const text = result.text.slice(0, MAX_TRANSCRIPT_CHARS);
  await prisma.$transaction([
    prisma.meetingTranscript.upsert({
      where: { id_recording: idRecording },
      create: {
        id_recording: idRecording,
        language: result.language.slice(0, 10),
        text,
        segments_json: JSON.stringify(result.segments),
        model: result.model?.slice(0, 100) ?? null,
        processing_ms: result.processingMs,
      },
      update: { text, segments_json: JSON.stringify(result.segments), model: result.model?.slice(0, 100) ?? null, processing_ms: result.processingMs },
    }),
    prisma.meetingRecording.update({ where: { id_recording: idRecording }, data: { status: 'ready', error: null, updated_at: now } }),
  ]);
}

/**
 * The audio has no sound (2026-12-23): no transcript, no summary request. The recording ends in «error»
 * with the reason and a system notice stays in the conversation; system notices never reach an agent.
 */
export async function closeSilentJob(idRecording: number, workerId: string, now: Date = new Date()): Promise<void> {
  const rec = await claimedBy(idRecording, workerId);
  const done = await prisma.meetingRecording.updateMany({
    where: { id_recording: idRecording, status: 'transcribing', worker_id: rec.worker_id },
    data: { status: 'error', error: SILENT_RECORDING_ERROR },
  });
  if (done.count !== 1) return;
  await prisma.$transaction([
    prisma.chatMessage.create({
      data: {
        id_conversation: rec.id_conversation,
        role: 'system',
        body: silentRecordingNotice(rec.title, rec.duration_ms),
        created_at: now,
        delivered_at: now,
      },
    }),
    prisma.chatConversation.update({ where: { id: rec.id_conversation }, data: { last_message_at: now } }),
  ]);
}

export async function failJob(idRecording: number, workerId: string, reason: string): Promise<void> {
  const rec = await claimedBy(idRecording, workerId);
  const final = rec.attempts >= MAX_JOB_ATTEMPTS;
  await prisma.meetingRecording.update({
    where: { id_recording: idRecording },
    data: final
      ? { status: 'error', error: reason.slice(0, 500) || 'La transcripción falló.' }
      : { status: 'pending', claimed_at: null, worker_id: null, error: reason.slice(0, 500) || null },
  });
}

/* ───────────────────────────── Summary (agent of the thread) ───────────────────────────── */

/**
 * Publishes the transcript in the thread as the person who recorded, so the thread's agent writes the
 * summary. Idempotent: only one message per recording (summary_posted_at is set atomically first).
 */
export async function postTranscriptToAgent(idRecording: number, now: Date = new Date()): Promise<{ posted: boolean; idMessage: number | null; reason?: string }> {
  const rec = await prisma.meetingRecording.findUnique({ where: { id_recording: idRecording }, include: { transcript: true } });
  if (!rec || rec.status !== 'ready' || !rec.transcript) return { posted: false, idMessage: null, reason: 'La transcripción no está lista.' };
  if (rec.summary_posted_at) return { posted: false, idMessage: rec.id_message_summary, reason: 'Ya se envió al asistente.' };

  const owner = await prisma.user.findUnique({ where: { id: rec.id_user }, select: { id: true, email: true, name: true, isActive: true } });
  if (!owner || !owner.isActive) return { posted: false, idMessage: null, reason: 'La persona que grabó ya no está activa.' };
  const guard = await guardConversationForUser({ id: owner.id, email: owner.email }, rec.id_conversation);
  if ('response' in guard) return { posted: false, idMessage: null, reason: 'La persona que grabó ya no tiene acceso a la conversación.' };
  if (guard.kind === 'project' && !guard.projectWritable.ok) return { posted: false, idMessage: null, reason: guard.projectWritable.motivo };

  // Claim the post (two callers at once: the worker and the browser).
  const claim = await prisma.meetingRecording.updateMany({
    where: { id_recording: idRecording, status: 'ready', summary_posted_at: null },
    data: { summary_posted_at: now },
  });
  if (claim.count !== 1) return { posted: false, idMessage: null, reason: 'Ya se envió al asistente.' };

  try {
    const segments = parseSegments(rec.transcript.segments_json);
    const transcript = transcriptLines(rec.transcript.text, segments);
    const markdown = buildTranscriptMarkdown({
      title: rec.title,
      startedAt: rec.started_at,
      durationMs: rec.duration_ms,
      recordedBy: owner.name?.trim() || owner.email,
      model: rec.transcript.model,
      text: rec.transcript.text,
      segments,
    });
    let uploaded: UploadedChatAttachment[] = [];
    try {
      const blob = new Blob([markdown], { type: 'text/markdown' });
      uploaded = await uploadChatAttachments(
        rec.id_conversation,
        [{ fileName: transcriptFileName(rec.title, rec.started_at), contentType: 'text/markdown', size: blob.size, blob }],
        now
      );
    } catch (error) {
      // Without OneDrive the transcript still goes inline (cut to the message limit).
      console.warn('[meeting-recorder] transcript attachment upload failed; posting inline only:', (error as Error)?.message);
    }
    const { body } = buildSummaryRequest({
      title: rec.title,
      startedAt: rec.started_at,
      durationMs: rec.duration_ms,
      transcript,
      maxChars: MAX_USER_MESSAGE_CHARS,
      hasAttachment: uploaded.length > 0,
      inProject: guard.kind === 'project',
    });
    const { message } = await publicarMensajeDePersona(guard as ConversationGuardOk, {
      body,
      uploaded,
      clientIp: null,
      userAgent: brandText('SynerLink meeting recorder'),
      now,
    });
    await prisma.meetingRecording.update({ where: { id_recording: idRecording }, data: { id_message_summary: message.id } });
    return { posted: true, idMessage: message.id };
  } catch (error) {
    await prisma.meetingRecording.update({ where: { id_recording: idRecording }, data: { summary_posted_at: null } }).catch(() => undefined);
    throw error;
  }
}
