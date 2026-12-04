import { beforeEach, describe, expect, it, vi } from 'vitest';

// Self-hosted Whisper for chat voice notes (2026-12-04): job creation, inbox hold, claim, result.

const db = vi.hoisted(() => {
  const tx = {
    chatMessage: { updateMany: vi.fn(), create: vi.fn() },
    chatConversation: { update: vi.fn() },
    chatVoiceTranscription: { update: vi.fn() },
  };
  return {
    tx,
    prisma: {
      chatVoiceTranscription: { findMany: vi.fn(), findUnique: vi.fn(), updateMany: vi.fn(), update: vi.fn() },
      chatAttachment: { findFirst: vi.fn() },
      chatMessage: { findUnique: vi.fn() },
      $transaction: vi.fn(async (fn: (t: typeof tx) => unknown) => fn(tx)),
    },
  };
});
vi.mock('../../prisma', () => ({ prisma: db.prisma }));

import {
  VOICE_JOB_MAX_ATTEMPTS,
  WORKER_ALIVE_MS,
  claimVoiceJob,
  completeVoiceJob,
  failVoiceJob,
  markWorkerSeen,
  resetWorkerHeartbeat,
  voiceHoldWhere,
  voiceJobCreate,
  voiceTranscriptState,
  workerSeenRecently,
} from '../voice-transcription-queue';
import { buildLateTranscriptNotice, buildVoiceNoteBody, parseVoiceNoteBody } from '../voice-note';
import { isWorkerTranscriptionEnabled, transcribeVoiceNote, voiceTranscriptionConfig } from '../voice-transcription';

const TOKEN = 't'.repeat(40);
const ON = { CHAT_VOICE_STT_PROVIDER: 'whisper-local', MEETING_TRANSCRIBER_TOKEN: TOKEN } as unknown as NodeJS.ProcessEnv;
const NOW = new Date('2026-12-04T15:00:00Z');
const PENDING_BODY = buildVoiceNoteBody(18_000, null, { pending: true });

beforeEach(() => {
  vi.clearAllMocks();
  resetWorkerHeartbeat();
  db.prisma.$transaction.mockImplementation(async (fn: (t: typeof db.tx) => unknown) => fn(db.tx));
});

describe('configuration', () => {
  it('whisper-local needs the worker token; it never calls Deepgram', async () => {
    expect(isWorkerTranscriptionEnabled(ON)).toBe(true);
    expect(isWorkerTranscriptionEnabled({ CHAT_VOICE_STT_PROVIDER: 'whisper-local' } as unknown as NodeJS.ProcessEnv)).toBe(false);
    expect(isWorkerTranscriptionEnabled({ CHAT_VOICE_STT_PROVIDER: 'worker', MEETING_TRANSCRIBER_TOKEN: TOKEN } as unknown as NodeJS.ProcessEnv)).toBe(true);
    expect(isWorkerTranscriptionEnabled({ CHAT_VOICE_STT_PROVIDER: 'deepgram', CHAT_VOICE_DEEPGRAM_KEY: 'k' } as unknown as NodeJS.ProcessEnv)).toBe(false);
    const fetchImpl = vi.fn();
    expect(await transcribeVoiceNote(new Blob(['x']), 'webm', { env: ON, fetchImpl })).toEqual({ status: 'disabled' });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('hold defaults to 90 s and is clamped', () => {
    expect(voiceTranscriptionConfig(ON).holdMs).toBe(90_000);
    expect(voiceTranscriptionConfig({ ...ON, CHAT_VOICE_STT_HOLD_MS: '999999' }).holdMs).toBe(180_000);
    expect(voiceTranscriptionConfig({ ...ON, CHAT_VOICE_STT_HOLD_MS: '0' }).holdMs).toBe(0);
    expect(voiceTranscriptionConfig({ ...ON, CHAT_VOICE_STT_HOLD_MS: 'abc' }).holdMs).toBe(90_000);
  });
});

describe('body format', () => {
  it('pending body is recognised and is not a transcript', () => {
    expect(PENDING_BODY.startsWith('[Nota de voz · 0:18]\n')).toBe(true);
    expect(parseVoiceNoteBody(PENDING_BODY)).toEqual({ durationMs: 18_000, transcript: null, pending: true });
    expect(parseVoiceNoteBody(buildVoiceNoteBody(18_000, null))?.pending).toBe(false);
    expect(parseVoiceNoteBody(buildVoiceNoteBody(18_000, 'hola'))).toEqual({ durationMs: 18_000, transcript: 'hola', pending: false });
  });

  it('late notice carries the text and is not drawn as a voice note', () => {
    const notice = buildLateTranscriptNotice(18_000, '  revise  la solicitud ');
    expect(notice).toBe('[Transcripción de la nota de voz anterior · 0:18]\nTranscripción automática: revise la solicitud');
    expect(parseVoiceNoteBody(notice)).toBeNull();
  });
});

describe('sending side', () => {
  it('off = no job and no inbox filter', () => {
    expect(voiceJobCreate(18_000, NOW, {} as NodeJS.ProcessEnv)).toBeNull();
    expect(voiceHoldWhere(NOW, {} as NodeJS.ProcessEnv)).toEqual({});
  });

  it('holds the note while a worker is alive', () => {
    const job = voiceJobCreate(18_000, NOW, ON)!;
    expect(job.status).toBe('pending');
    expect(job.duration_ms).toBe(18_000);
    expect((job.hold_until as Date).getTime() - NOW.getTime()).toBe(90_000);
    expect(voiceHoldWhere(NOW, ON)).toEqual({
      NOT: { voiceTranscription: { is: { status: { in: ['pending', 'processing'] }, hold_until: { gt: NOW } } } },
    });
  });

  it('does not hold when the worker has not been seen for a while', () => {
    markWorkerSeen(new Date(NOW.getTime() - WORKER_ALIVE_MS - 1000));
    expect(workerSeenRecently(NOW)).toBe(false);
    const job = voiceJobCreate(18_000, NOW, ON)!;
    expect((job.hold_until as Date).getTime()).toBe(NOW.getTime());
  });
});

describe('worker side', () => {
  it('claims the shortest pending note with an optimistic lock and returns its audio info', async () => {
    db.prisma.chatVoiceTranscription.findMany
      .mockResolvedValueOnce([]) // expired leases
      .mockResolvedValueOnce([
        { id_message: 7, status: 'pending', claimed_at: null, duration_ms: 4000 },
        { id_message: 5, status: 'pending', claimed_at: null, duration_ms: 9000 },
      ]);
    db.prisma.chatVoiceTranscription.updateMany.mockResolvedValueOnce({ count: 0 }).mockResolvedValueOnce({ count: 1 });
    db.prisma.chatAttachment.findFirst.mockResolvedValue({ content_type: 'audio/mp4', size_bytes: 1234, onedrive_item_id: 'X' });

    const job = await claimVoiceJob('horus-pruebas', NOW);
    expect(job).toEqual({ id: 5, kind: 'voice-note', durationMs: 9000, mimeType: 'audio/mp4', bytes: 1234, language: 'es' });
    const query = db.prisma.chatVoiceTranscription.findMany.mock.calls[1][0];
    expect(query.orderBy).toEqual([{ duration_ms: 'asc' }, { id_message: 'asc' }]);
    expect(db.prisma.chatVoiceTranscription.updateMany.mock.calls[1][0].data).toMatchObject({ status: 'processing', worker_id: 'horus-pruebas' });
    expect(workerSeenRecently(NOW)).toBe(true);
  });

  it('writes the transcript into the body in time: no notice', async () => {
    db.prisma.chatVoiceTranscription.findUnique.mockResolvedValue({
      status: 'processing',
      worker_id: 'w',
      duration_ms: 18_000,
      hold_until: new Date(NOW.getTime() + 60_000),
      attempts: 1,
    });
    db.prisma.chatMessage.findUnique.mockResolvedValue({
      id: 9,
      id_conversation: 3,
      body: PENDING_BODY,
      id_user_author: 'u1',
      delivered_at: null,
      deliveries: [],
      conversation: { kind: 'direct' },
    });
    const r = await completeVoiceJob(9, 'w', { text: 'Hola, revise la solicitud', model: 'whisperkit', processingMs: 3000 }, NOW);
    expect(r).toEqual({ status: 'done', idNotice: null });
    expect(db.tx.chatMessage.updateMany).toHaveBeenCalledWith({
      where: { id: 9, body: PENDING_BODY },
      data: { body: '[Nota de voz · 0:18]\nTranscripción automática: Hola, revise la solicitud' },
    });
    expect(db.tx.chatMessage.create).not.toHaveBeenCalled();
    expect(db.tx.chatVoiceTranscription.update.mock.calls[0][0].data).toMatchObject({ status: 'done', transcript: 'Hola, revise la solicitud' });
  });

  it('late transcript: notice for the agent that already got the audio', async () => {
    db.prisma.chatVoiceTranscription.findUnique.mockResolvedValue({
      status: 'processing',
      worker_id: 'w',
      duration_ms: 18_000,
      hold_until: new Date(NOW.getTime() - 30_000),
      attempts: 1,
    });
    db.prisma.chatMessage.findUnique.mockResolvedValue({
      id: 9,
      id_conversation: 3,
      body: PENDING_BODY,
      id_user_author: 'u1',
      delivered_at: new Date(NOW.getTime() - 20_000),
      deliveries: [],
      conversation: { kind: 'direct' },
    });
    db.tx.chatMessage.create.mockResolvedValue({ id: 10 });
    const r = await completeVoiceJob(9, 'w', { text: 'Hola', model: null, processingMs: null }, NOW);
    expect(r).toEqual({ status: 'done', idNotice: 10 });
    const data = db.tx.chatMessage.create.mock.calls[0][0].data;
    expect(data).toMatchObject({ role: 'user', id_user_author: 'u1', id_reply_to: 9, id_conversation: 3 });
    expect(data.body).toContain('Transcripción automática: Hola');
    expect(data.delivered_at).toBeUndefined(); // the main agent must pick it up
  });

  it('never overwrites a deleted note', async () => {
    db.prisma.chatVoiceTranscription.findUnique.mockResolvedValue({ status: 'processing', worker_id: 'w', duration_ms: 1000, hold_until: NOW, attempts: 1 });
    db.prisma.chatMessage.findUnique.mockResolvedValue({ id: 9, id_conversation: 3, body: '', id_user_author: 'u1', delivered_at: NOW, deliveries: [], conversation: { kind: 'direct' } });
    await completeVoiceJob(9, 'w', { text: 'Hola', model: null, processingMs: null }, NOW);
    expect(db.tx.chatMessage.updateMany).not.toHaveBeenCalled();
    expect(db.tx.chatMessage.create).not.toHaveBeenCalled();
  });

  it('rejects a result from a worker that does not hold the job', async () => {
    db.prisma.chatVoiceTranscription.findUnique.mockResolvedValue({ status: 'processing', worker_id: 'other' });
    await expect(completeVoiceJob(9, 'w', { text: 'x', model: null, processingMs: null }, NOW)).rejects.toMatchObject({ status: 409 });
  });

  it('a failure goes back to the queue, and after the last attempt says «sin transcripción»', async () => {
    db.prisma.chatVoiceTranscription.findUnique.mockResolvedValueOnce({ status: 'processing', worker_id: 'w', attempts: 1 });
    await failVoiceJob(9, 'w', 'ffmpeg', NOW);
    expect(db.prisma.chatVoiceTranscription.update.mock.calls[0][0].data).toMatchObject({ status: 'pending', worker_id: null });

    db.prisma.chatVoiceTranscription.findUnique
      .mockResolvedValueOnce({ status: 'processing', worker_id: 'w', attempts: VOICE_JOB_MAX_ATTEMPTS })
      .mockResolvedValueOnce({ duration_ms: 18_000 });
    db.prisma.chatMessage.findUnique.mockResolvedValue({ body: PENDING_BODY });
    await failVoiceJob(9, 'w', 'ffmpeg', NOW);
    expect(db.tx.chatMessage.updateMany.mock.calls[0][0].data.body).toBe(buildVoiceNoteBody(18_000, null));
    expect(db.tx.chatVoiceTranscription.update.mock.calls[0][0].data).toMatchObject({ status: 'error' });
  });
});

describe('interface state', () => {
  it('reports done, pending and stale', async () => {
    db.prisma.chatVoiceTranscription.findUnique.mockResolvedValueOnce({ status: 'done', transcript: 'hola', created_at: NOW });
    expect(await voiceTranscriptState(1, NOW)).toEqual({ status: 'done', transcript: 'hola', stale: false });
    db.prisma.chatVoiceTranscription.findUnique.mockResolvedValueOnce({ status: 'pending', transcript: null, created_at: new Date(NOW.getTime() - 11 * 60_000) });
    expect(await voiceTranscriptState(1, NOW)).toEqual({ status: 'pending', transcript: null, stale: true });
    db.prisma.chatVoiceTranscription.findUnique.mockResolvedValueOnce(null);
    expect(await voiceTranscriptState(1, NOW)).toEqual({ status: 'none', transcript: null, stale: false });
  });
});
