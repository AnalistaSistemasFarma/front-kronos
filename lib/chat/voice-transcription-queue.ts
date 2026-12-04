import 'server-only';
import type { Prisma } from '../../app/generated/prisma';
import { prisma } from '../prisma';
import { noticeTargets } from './message-edit-rules';
import { buildLateTranscriptNotice, buildVoiceNoteBody, cleanTranscript, parseVoiceNoteBody } from './voice-note';
import { isWorkerTranscriptionEnabled, voiceTranscriptionConfig } from './voice-transcription';

/**
 * VOICE NOTES transcribed by the company's OWN Whisper (2026-12-04, Nicolás Rivera, SynerLink conv 1
 * msg 46266). No third party: the audio never leaves the company.
 *
 * Flow (CHAT_VOICE_STT_PROVIDER=whisper-local):
 *   1. POST /api/chat/conversations/<id>/messages saves the voice note with a «transcribing» body and
 *      a chat_voice_transcription row IN THE SAME WRITE (so no agent can see the message before the
 *      row exists). `hold_until` = now + CHAT_VOICE_STT_HOLD_MS (90 s by default).
 *   2. The agents' inbox (app/api/chat/agent/inbox) skips the message while it is HELD:
 *      status pending/processing AND hold_until in the future (voiceHoldWhere below). No sweeper is
 *      needed: when the time passes the filter stops matching by itself.
 *   3. The worker of «Grabar reunión» (scripts/meeting-transcriber/worker.mjs, pull model, Bearer
 *      MEETING_TRANSCRIBER_TOKEN) long-polls POST /api/chat/voice-transcriptions/worker/claim, downloads
 *      the audio, transcribes it and posts the text back.
 *   4. completeVoiceJob writes the transcript into chat_message.body and marks the row done in one
 *      transaction: that same update RELEASES the hold, so the agent receives audio + text.
 *   5. If the transcript is LATE (after hold_until) the agents that already picked up the audio get a
 *      notice message with the text (same mechanism as «mensaje editado», lib/chat/message-edit.ts).
 *
 * If the worker has not been seen recently (down, Mac asleep), new notes are not held at all: they go
 * out audio-only at once and the transcript follows as a notice when the worker comes back.
 */

export const VOICE_JOB_MAX_ATTEMPTS = 3;
/** A claimed job not answered in this time goes back to the queue. */
export const VOICE_JOB_LEASE_MS = 5 * 60_000;
/** Older jobs are not worth transcribing any more (the conversation moved on). */
export const VOICE_JOB_MAX_AGE_MS = 24 * 60 * 60_000;
/** Without a claim from any worker in this time the worker counts as down (no hold). */
export const WORKER_ALIVE_MS = 2 * 60_000;
/** Pending for longer than this = the interface stops saying «transcribing». */
export const VOICE_JOB_STALE_MS = 10 * 60_000;

const HELD_STATUSES = ['pending', 'processing'];
const LATE_MARGIN_MS = 5_000;

export class VoiceJobError extends Error {
  constructor(
    message: string,
    public readonly status: number
  ) {
    super(message);
    this.name = 'VoiceJobError';
  }
}

/* ───────────────────────────── Worker heartbeat ───────────────────────────── */

const HEARTBEAT_KEY = Symbol.for('synerlink.voiceTranscriptionWorkerSeenAt');
type HeartbeatHolder = { [HEARTBEAT_KEY]?: number };

/** Records that a worker asked for work (in memory; the app is a single process). */
export function markWorkerSeen(now: Date = new Date()): void {
  (globalThis as HeartbeatHolder)[HEARTBEAT_KEY] = now.getTime();
}

/**
 * Is a worker polling? Unknown (the app just restarted) counts as alive: the hold is bounded anyway
 * and the worker long-polls, so it shows up within seconds.
 */
export function workerSeenRecently(now: Date = new Date()): boolean {
  const seen = (globalThis as HeartbeatHolder)[HEARTBEAT_KEY];
  return seen === undefined || now.getTime() - seen <= WORKER_ALIVE_MS;
}

/** Test helper. */
export function resetWorkerHeartbeat(): void {
  delete (globalThis as HeartbeatHolder)[HEARTBEAT_KEY];
}

/* ───────────────────────────── Sending side ───────────────────────────── */

/**
 * Nested create for chat_message.create when the note goes to the worker, or null when the
 * self-hosted path is off. Without a live worker the hold is 0 (delivered at once, text later).
 */
export function voiceJobCreate(
  durationMs: number,
  now: Date,
  env: NodeJS.ProcessEnv = process.env
): Prisma.ChatVoiceTranscriptionCreateWithoutMessageInput | null {
  if (!isWorkerTranscriptionEnabled(env)) return null;
  const holdMs = workerSeenRecently(now) ? voiceTranscriptionConfig(env).holdMs : 0;
  return {
    status: 'pending',
    duration_ms: Math.max(0, Math.round(durationMs)),
    hold_until: new Date(now.getTime() + holdMs),
    created_at: now,
  };
}

/**
 * Filter for the agents' inbox: leaves out the voice notes still waiting for their transcript.
 * Empty when the self-hosted path is off, so the inbox query is exactly the old one (and never
 * touches a table that may not exist yet).
 */
export function voiceHoldWhere(now: Date = new Date(), env: NodeJS.ProcessEnv = process.env): Prisma.ChatMessageWhereInput {
  if (!isWorkerTranscriptionEnabled(env)) return {};
  return { NOT: { voiceTranscription: { is: { status: { in: HELD_STATUSES }, hold_until: { gt: now } } } } };
}

/* ───────────────────────────── Worker side ───────────────────────────── */

export interface ClaimedVoiceJob {
  /** = id of the chat message. */
  id: number;
  kind: 'voice-note';
  durationMs: number;
  mimeType: string;
  bytes: number;
  language: 'es';
}

/** Takes the next voice note to transcribe (shortest first), or null. Optimistic lock per row. */
export async function claimVoiceJob(workerId: string, now: Date = new Date()): Promise<ClaimedVoiceJob | null> {
  markWorkerSeen(now);
  const leaseLimit = new Date(now.getTime() - VOICE_JOB_LEASE_MS);
  const oldest = new Date(now.getTime() - VOICE_JOB_MAX_AGE_MS);

  // Expired leases that used every attempt end in «error» (the body stops saying «transcribing»).
  const dead = await prisma.chatVoiceTranscription.findMany({
    where: { status: 'processing', claimed_at: { lt: leaseLimit }, attempts: { gte: VOICE_JOB_MAX_ATTEMPTS } },
    select: { id_message: true },
    take: 20,
  });
  for (const d of dead) await finishWithoutTranscript(d.id_message, 'La transcripción no terminó después de varios intentos.', now);

  const candidates = await prisma.chatVoiceTranscription.findMany({
    where: {
      attempts: { lt: VOICE_JOB_MAX_ATTEMPTS },
      created_at: { gt: oldest },
      OR: [{ status: 'pending' }, { status: 'processing', claimed_at: { lt: leaseLimit } }],
    },
    orderBy: [{ duration_ms: 'asc' }, { id_message: 'asc' }],
    take: 5,
    select: { id_message: true, status: true, claimed_at: true, duration_ms: true },
  });
  for (const c of candidates) {
    const taken = await prisma.chatVoiceTranscription.updateMany({
      where: { id_message: c.id_message, status: c.status, claimed_at: c.claimed_at },
      data: { status: 'processing', worker_id: workerId.slice(0, 100), claimed_at: now, attempts: { increment: 1 }, error: null },
    });
    if (taken.count !== 1) continue;
    const attachment = await prisma.chatAttachment.findFirst({
      where: { id_message: c.id_message },
      orderBy: { id: 'asc' },
      select: { content_type: true, size_bytes: true, onedrive_item_id: true },
    });
    if (!attachment?.onedrive_item_id) {
      await finishWithoutTranscript(c.id_message, 'La nota de voz no tiene audio.', now);
      continue;
    }
    return {
      id: c.id_message,
      kind: 'voice-note',
      durationMs: c.duration_ms,
      mimeType: attachment.content_type || 'audio/webm',
      bytes: attachment.size_bytes ?? 0,
      language: 'es',
    };
  }
  return null;
}

async function claimedBy(idMessage: number, workerId: string) {
  const job = await prisma.chatVoiceTranscription.findUnique({ where: { id_message: idMessage } });
  if (!job || job.status !== 'processing' || job.worker_id !== workerId.slice(0, 100)) {
    throw new VoiceJobError('El trabajo no está asignado a este transcriptor.', 409);
  }
  return job;
}

/** OneDrive item of the audio of a job this worker holds. */
export async function voiceJobAudioItem(idMessage: number, workerId: string): Promise<string> {
  await claimedBy(idMessage, workerId);
  const attachment = await prisma.chatAttachment.findFirst({
    where: { id_message: idMessage },
    orderBy: { id: 'asc' },
    select: { onedrive_item_id: true },
  });
  if (!attachment?.onedrive_item_id) throw new VoiceJobError('La nota de voz no tiene audio.', 404);
  return attachment.onedrive_item_id;
}

export interface VoiceJobOutcome {
  status: 'done' | 'empty';
  /** The agents had already picked up the audio: a notice with the text was posted for them. */
  idNotice: number | null;
}

/**
 * Saves the transcript: body + row in one transaction (that update releases the hold). Late = after
 * hold_until: the agents that already got the audio receive a notice with the text.
 */
export async function completeVoiceJob(
  idMessage: number,
  workerId: string,
  result: { text: string; model: string | null; processingMs: number | null },
  now: Date = new Date()
): Promise<VoiceJobOutcome> {
  const job = await claimedBy(idMessage, workerId);
  const text = cleanTranscript(result.text);
  const status = text ? 'done' : 'empty';

  const message = await prisma.chatMessage.findUnique({
    where: { id: idMessage },
    select: {
      id: true,
      id_conversation: true,
      body: true,
      id_user_author: true,
      delivered_at: true,
      deliveries: { select: { id_agent: true, delivered_at: true } },
      conversation: { select: { kind: true } },
    },
  });
  if (!message) throw new VoiceJobError('Mensaje no encontrado.', 404);
  const parsed = parseVoiceNoteBody(message.body);
  // Deleted (body '') or otherwise changed meanwhile: keep the row, never touch the body.
  const bodyStillPending = parsed?.pending === true;
  // 5 s of margin: the inbox may release the note while this request runs. The notice still only goes
  // to agents that really picked the audio up (noticeTargets reads the delivery marks).
  const late = now.getTime() + LATE_MARGIN_MS > job.hold_until.getTime();

  const kind = message.conversation.kind;
  const mainThread = kind === 'direct' || kind === 'project';
  const targets = noticeTargets({
    conversationKind: kind,
    mainDelivered: message.delivered_at !== null,
    deliveries: message.deliveries.map((d) => ({ id_agent: d.id_agent, delivered: d.delivered_at !== null })),
  });
  const notify = Boolean(text) && bodyStillPending && late && (targets.main || targets.agents.length > 0);

  return prisma.$transaction(async (tx) => {
    if (bodyStillPending) {
      await tx.chatMessage.updateMany({
        where: { id: idMessage, body: message.body },
        data: { body: buildVoiceNoteBody(job.duration_ms, text || null) },
      });
    }
    let idNotice: number | null = null;
    if (notify) {
      const notice = await tx.chatMessage.create({
        data: {
          id_conversation: message.id_conversation,
          role: 'user',
          body: buildLateTranscriptNotice(job.duration_ms, text),
          created_at: now,
          id_user_author: message.id_user_author,
          id_reply_to: idMessage,
          // Only the agents that had the audio: in a direct/project thread the main agent only if it got it.
          ...(mainThread && !targets.main ? { delivered_at: now } : {}),
          ...(targets.agents.length > 0 ? { deliveries: { create: targets.agents.map((idAgent) => ({ id_agent: idAgent })) } } : {}),
        },
        select: { id: true },
      });
      idNotice = notice.id;
      await tx.chatConversation.update({ where: { id: message.id_conversation }, data: { last_message_at: now } });
    }
    await tx.chatVoiceTranscription.update({
      where: { id_message: idMessage },
      data: {
        status,
        transcript: text || null,
        model: result.model ? result.model.slice(0, 100) : null,
        processing_ms: result.processingMs,
        completed_at: now,
        error: null,
        id_followup_message: idNotice,
      },
    });
    return { status, idNotice };
  });
}

/** Body says «no transcript» and the row is closed with the reason. Never throws on a missing message. */
async function finishWithoutTranscript(idMessage: number, reason: string, now: Date): Promise<void> {
  const job = await prisma.chatVoiceTranscription.findUnique({ where: { id_message: idMessage }, select: { duration_ms: true } });
  if (!job) return;
  const message = await prisma.chatMessage.findUnique({ where: { id: idMessage }, select: { body: true } });
  await prisma.$transaction(async (tx) => {
    if (message && parseVoiceNoteBody(message.body)?.pending) {
      await tx.chatMessage.updateMany({
        where: { id: idMessage, body: message.body },
        data: { body: buildVoiceNoteBody(job.duration_ms, null) },
      });
    }
    await tx.chatVoiceTranscription.update({
      where: { id_message: idMessage },
      data: { status: 'error', error: reason.slice(0, 500), completed_at: now },
    });
  });
}

/** The worker could not transcribe: back to the queue, or «error» after the last attempt. */
export async function failVoiceJob(idMessage: number, workerId: string, reason: string, now: Date = new Date()): Promise<void> {
  const job = await claimedBy(idMessage, workerId);
  if (job.attempts >= VOICE_JOB_MAX_ATTEMPTS) {
    await finishWithoutTranscript(idMessage, reason || 'La transcripción falló.', now);
    return;
  }
  await prisma.chatVoiceTranscription.update({
    where: { id_message: idMessage },
    data: { status: 'pending', claimed_at: null, worker_id: null, error: reason.slice(0, 500) || null },
  });
}

/* ───────────────────────────── Interface ───────────────────────────── */

export interface VoiceTranscriptState {
  status: 'pending' | 'processing' | 'done' | 'empty' | 'error' | 'none';
  transcript: string | null;
  /** Still pending after VOICE_JOB_STALE_MS: the interface stops saying «transcribing». */
  stale: boolean;
}

/** What the voice note bubble asks while it shows «Transcribiendo…». */
export async function voiceTranscriptState(idMessage: number, now: Date = new Date()): Promise<VoiceTranscriptState> {
  const job = await prisma.chatVoiceTranscription.findUnique({
    where: { id_message: idMessage },
    select: { status: true, transcript: true, created_at: true },
  });
  if (!job) return { status: 'none', transcript: null, stale: false };
  const status = (['pending', 'processing', 'done', 'empty', 'error'].includes(job.status) ? job.status : 'error') as VoiceTranscriptState['status'];
  const waiting = status === 'pending' || status === 'processing';
  return {
    status,
    transcript: status === 'done' ? job.transcript : null,
    stale: waiting && now.getTime() - job.created_at.getTime() > VOICE_JOB_STALE_MS,
  };
}
