import { beforeEach, describe, expect, it, vi } from 'vitest';

// Service of «Grabar reunión» with the database, the chat gate, OneDrive and the disk mocked.

const m = vi.hoisted(() => ({
  prisma: {
    meetingRecording: { findUnique: vi.fn(), findMany: vi.fn(), updateMany: vi.fn(), update: vi.fn(), count: vi.fn(), create: vi.fn() },
    meetingRecordingChunk: { findUnique: vi.fn(), findMany: vi.fn(), create: vi.fn(), findFirst: vi.fn() },
    meetingRecordingDismissal: { create: vi.fn(), deleteMany: vi.fn() },
    meetingTranscript: { upsert: vi.fn(), findUnique: vi.fn() },
    user: { findUnique: vi.fn() },
    chatMessage: { create: vi.fn() },
    chatConversation: { update: vi.fn() },
    $transaction: vi.fn(),
  },
  guardConversation: vi.fn(),
  guardConversationForUser: vi.fn(),
  publicar: vi.fn(),
  upload: vi.fn(),
  writeChunk: vi.fn(),
  deleteAudio: vi.fn(),
}));

vi.mock('../../prisma', () => ({ prisma: m.prisma }));
vi.mock('../../chat/http', () => ({ guardConversation: m.guardConversation, guardConversationForUser: m.guardConversationForUser }));
vi.mock('../../chat/publicar-mensaje', () => ({ publicarMensajeDePersona: m.publicar })); // english-check-ignore: mock of a legacy export
vi.mock('../../chat/attachmentStorage', () => ({ uploadChatAttachments: m.upload }));
vi.mock('../storage', () => ({ writeChunk: m.writeChunk, deleteRecordingAudio: m.deleteAudio }));

import {
  MeetingRecorderError,
  appendChunk,
  assertRecordableThread,
  claimNextJob,
  closeSilentJob,
  completeJob,
  deleteRecording,
  dtoOf,
  failJob,
  finishRecording,
  keepRecordingAlive,
  listRecordings,
  loadRecordingForUser,
  postTranscriptToAgent,
  setRecordingDismissed,
} from '../service';

const user = { id: 'u1', email: 'ana@gsslatam.com' };
const base = {
  id_recording: 7,
  id_conversation: 12,
  id_project: null,
  id_user: 'u1',
  title: 'Comité',
  status: 'recording',
  mime_type: 'audio/webm',
  with_meeting_audio: false,
  started_at: new Date('2026-12-03T20:00:00Z'),
  ended_at: null,
  duration_ms: null,
  total_bytes: BigInt(0),
  chunk_count: 0,
  last_chunk_at: null,
  worker_id: null,
  claimed_at: null,
  attempts: 0,
  error: null,
  id_message_summary: null,
  summary_posted_at: null,
  audio_deleted_at: null,
  deleted_at: null,
  deleted_by: null,
  created_at: new Date(),
  updated_at: new Date(),
};
const directGuard = { user, conversationId: 12, kind: 'direct', idAgent: 3 };

beforeEach(() => {
  vi.clearAllMocks();
  m.prisma.$transaction.mockImplementation(async (ops: unknown) => ops);
  m.prisma.meetingRecording.findMany.mockResolvedValue([]);
  m.prisma.meetingRecording.updateMany.mockResolvedValue({ count: 1 });
  m.deleteAudio.mockResolvedValue(undefined);
});

describe('access', () => {
  it('only direct agent threads and writable project threads can record', () => {
    expect(() => assertRecordableThread(directGuard as never)).not.toThrow();
    expect(() => assertRecordableThread({ ...directGuard, kind: 'people' } as never)).toThrow(MeetingRecorderError);
    expect(() => assertRecordableThread({ ...directGuard, kind: 'group' } as never)).toThrow(/asistente/);
    expect(() => assertRecordableThread({ ...directGuard, kind: 'project', projectWritable: { ok: false, motivo: 'Solo lectura' } } as never)).toThrow('Solo lectura');
  });

  it('404 when the user no longer has access to the thread (anti-IDOR), 403 for a non-owner action', async () => {
    m.prisma.meetingRecording.findUnique.mockResolvedValue(base);
    m.guardConversationForUser.mockResolvedValue({ response: new Response(null, { status: 404 }) });
    await expect(loadRecordingForUser(user, 7)).rejects.toMatchObject({ status: 404 });
    m.guardConversationForUser.mockResolvedValue(directGuard);
    await expect(loadRecordingForUser({ id: 'u2', email: 'x@y' }, 7, { ownerOnly: true })).rejects.toMatchObject({ status: 403 });
    await expect(loadRecordingForUser(user, 7, { ownerOnly: true })).resolves.toMatchObject({ recording: { id_recording: 7 } });
  });

  it('503 with a clear message when the SQL script was not run', async () => {
    m.prisma.meetingRecording.findUnique.mockRejectedValue(Object.assign(new Error('x'), { code: 'P2021' }));
    await expect(loadRecordingForUser(user, 7)).rejects.toMatchObject({ status: 503 });
  });
});

describe('delete and remove from the chat', () => {
  const ready = { ...base, status: 'ready' };

  it('a finished meeting is soft-deleted: hidden for everyone, audio left to the retention job', async () => {
    const now = new Date('2026-12-22T15:00:00Z');
    await expect(deleteRecording(ready as never, 'u1', now)).resolves.toMatchObject({ status: 'canceled', deleted_at: now, deleted_by: 'u1' });
    expect(m.prisma.meetingRecording.updateMany).toHaveBeenCalledWith({
      where: { id_recording: 7, status: { in: ['ready', 'error'] }, deleted_at: null },
      data: { status: 'canceled', deleted_at: now, deleted_by: 'u1' },
    });
    expect(m.deleteAudio).not.toHaveBeenCalled();
  });

  it.each(['pending', 'transcribing'])('409 while %s', async (status) => {
    await expect(deleteRecording({ ...base, status } as never, 'u1')).rejects.toMatchObject({ status: 409, message: expect.stringContaining('se transcribe') });
    expect(m.prisma.meetingRecording.updateMany).not.toHaveBeenCalled();
  });

  it('409 when the status changed in between; a live recording is still discarded with its audio', async () => {
    m.prisma.meetingRecording.updateMany.mockResolvedValueOnce({ count: 0 });
    await expect(deleteRecording(ready as never, 'u1')).rejects.toMatchObject({ status: 409 });
    m.prisma.meetingRecording.update.mockImplementation(async ({ data }: { data: unknown }) => data);
    await expect(deleteRecording(base as never, 'u1')).resolves.toMatchObject({ status: 'canceled' });
    expect(m.deleteAudio).toHaveBeenCalledWith(7);
  });

  it('a deleted meeting is 404 for everyone, the owner included', async () => {
    m.prisma.meetingRecording.findUnique.mockResolvedValue({ ...ready, status: 'canceled', deleted_at: new Date() });
    m.guardConversationForUser.mockResolvedValue(directGuard);
    await expect(loadRecordingForUser(user, 7)).rejects.toMatchObject({ status: 404 });
  });

  it('remove from the chat is stored per person and is idempotent', async () => {
    await setRecordingDismissed(ready as never, 'u2', true);
    expect(m.prisma.meetingRecordingDismissal.create).toHaveBeenCalledWith({ data: { id_recording: 7, id_user: 'u2' } });
    m.prisma.meetingRecordingDismissal.create.mockRejectedValueOnce(Object.assign(new Error('dup'), { code: 'P2002' }));
    await expect(setRecordingDismissed(ready as never, 'u2', true)).resolves.toBeUndefined();
    await setRecordingDismissed(ready as never, 'u2', false);
    expect(m.prisma.meetingRecordingDismissal.deleteMany).toHaveBeenCalledWith({ where: { id_recording: 7, id_user: 'u2' } });
  });

  it('a live recording cannot be removed and is never reported as removed', async () => {
    await expect(setRecordingDismissed(base as never, 'u2', true)).rejects.toMatchObject({ status: 409 });
    expect(m.prisma.meetingRecordingDismissal.create).not.toHaveBeenCalled();
    expect(dtoOf({ ...base, dismissals: [{ id_user: 'u1' }] } as never, 'u1').dismissed).toBe(false);
  });

  it('the list reads only the removals of the current person', async () => {
    m.prisma.meetingRecording.findMany.mockResolvedValueOnce([{ ...ready, dismissals: [{ id_user: 'u1' }] }, { ...ready, id_recording: 6, dismissals: [] }]);
    const list = await listRecordings(directGuard as never);
    expect(list.map((r) => [r.id, r.dismissed])).toEqual([[7, true], [6, false]]);
    expect(m.prisma.meetingRecording.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ include: { dismissals: { where: { id_user: 'u1' }, select: { id_user: true } } } })
    );
  });
});

describe('chunks', () => {
  it('stores a new chunk and is idempotent on retries', async () => {
    m.prisma.meetingRecordingChunk.findUnique.mockResolvedValueOnce(null);
    await expect(appendChunk(base as never, 0, 0, new Uint8Array([1, 2, 3]), new Date('2026-12-03T20:01:00Z'))).resolves.toEqual({ duplicate: false });
    expect(m.writeChunk).toHaveBeenCalledWith(7, 0, 0, expect.any(Uint8Array));
    m.prisma.meetingRecordingChunk.findUnique.mockResolvedValueOnce({ id_chunk: 1 });
    await expect(appendChunk(base as never, 0, 0, new Uint8Array([1]), new Date('2026-12-03T20:02:00Z'))).resolves.toEqual({ duplicate: true });
    expect(m.writeChunk).toHaveBeenCalledTimes(1);
  });

  it('rejects audio after the recording ended or past 3 hours', async () => {
    await expect(appendChunk({ ...base, status: 'pending' } as never, 0, 1, new Uint8Array([1]))).rejects.toMatchObject({ status: 409 });
    await expect(appendChunk(base as never, 0, 1, new Uint8Array([1]), new Date('2026-12-04T00:00:00Z'))).rejects.toMatchObject({ status: 409 });
  });

  it('finish queues the job; without audio it is canceled', async () => {
    m.prisma.meetingRecording.update.mockImplementation(async ({ data }: { data: unknown }) => data);
    await expect(finishRecording({ ...base, chunk_count: 2 } as never, 60_000, new Date('2026-12-03T20:01:10Z'))).resolves.toMatchObject({ status: 'pending', duration_ms: 60_000 });
    await expect(finishRecording(base as never, 1000)).resolves.toMatchObject({ status: 'canceled' });
  });
});

describe('worker jobs', () => {
  it('claims the oldest pending job with an optimistic lock and returns the segment layout', async () => {
    m.prisma.meetingRecording.findMany
      .mockResolvedValueOnce([]) // sweepAbandoned
      .mockResolvedValueOnce([{ id_recording: 7, status: 'pending', claimed_at: null }]);
    m.prisma.meetingRecording.findUnique.mockResolvedValue({ ...base, status: 'transcribing', duration_ms: 60_000 });
    m.prisma.meetingRecordingChunk.findMany.mockResolvedValue([
      { segment: 0, seq: 0, size_bytes: 10 },
      { segment: 0, seq: 1, size_bytes: 20 },
    ]);
    const job = await claimNextJob('horus', new Date('2026-12-03T21:00:00Z'));
    expect(job).toEqual({ id: 7, mimeType: 'audio/webm', durationMs: 60_000, language: 'es', segments: [{ segment: 0, chunks: 2, bytes: 30 }] });
    expect(m.prisma.meetingRecording.updateMany).toHaveBeenLastCalledWith(
      expect.objectContaining({ where: { id_recording: 7, status: 'pending', claimed_at: null }, data: expect.objectContaining({ status: 'transcribing', worker_id: 'horus' }) })
    );
  });

  it('another worker taking the job first means no job', async () => {
    m.prisma.meetingRecording.findMany.mockResolvedValueOnce([]).mockResolvedValueOnce([{ id_recording: 7, status: 'pending', claimed_at: null }]);
    m.prisma.meetingRecording.updateMany.mockResolvedValueOnce({ count: 0 }).mockResolvedValueOnce({ count: 0 });
    await expect(claimNextJob('horus')).resolves.toBeNull();
  });

  it('only the worker that holds the job can complete or fail it; failures retry until the last attempt', async () => {
    m.prisma.meetingRecording.findUnique.mockResolvedValue({ ...base, status: 'transcribing', worker_id: 'other', attempts: 1 });
    await expect(completeJob(7, 'horus', { text: 'x', segments: [], model: null, processingMs: 1, language: 'es' })).rejects.toMatchObject({ status: 409 });
    m.prisma.meetingRecording.findUnique.mockResolvedValue({ ...base, status: 'transcribing', worker_id: 'horus', attempts: 1 });
    await failJob(7, 'horus', 'ffmpeg falló');
    expect(m.prisma.meetingRecording.update).toHaveBeenLastCalledWith(expect.objectContaining({ data: expect.objectContaining({ status: 'pending' }) }));
    m.prisma.meetingRecording.findUnique.mockResolvedValue({ ...base, status: 'transcribing', worker_id: 'horus', attempts: 3 });
    await failJob(7, 'horus', 'ffmpeg falló');
    expect(m.prisma.meetingRecording.update).toHaveBeenLastCalledWith(expect.objectContaining({ data: expect.objectContaining({ status: 'error' }) }));
  });
});

describe('recording without sound and sign of life', () => {
  it('ends in error with a system notice; nothing is published for the agent', async () => {
    m.prisma.meetingRecording.findUnique.mockResolvedValue({ ...base, status: 'transcribing', worker_id: 'horus', duration_ms: 60_000 });
    m.prisma.meetingRecording.updateMany.mockResolvedValueOnce({ count: 1 });
    await closeSilentJob(7, 'horus');
    expect(m.prisma.meetingRecording.updateMany).toHaveBeenLastCalledWith(expect.objectContaining({ data: { status: 'error', error: expect.stringContaining('No se captó sonido') } }));
    expect(m.prisma.chatMessage.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ id_conversation: 12, role: 'system', delivered_at: expect.any(Date), body: expect.stringContaining('No se captó sonido') }),
    });
    expect(m.publicar).not.toHaveBeenCalled();
    m.prisma.meetingRecording.updateMany.mockResolvedValueOnce({ count: 0 });
    await closeSilentJob(7, 'horus');
    expect(m.prisma.chatMessage.create).toHaveBeenCalledTimes(1);
  });

  it('a paused recording is kept alive only while it is live', async () => {
    m.prisma.meetingRecording.updateMany.mockResolvedValueOnce({ count: 1 });
    await expect(keepRecordingAlive(base as never)).resolves.toBe(true);
    expect(m.prisma.meetingRecording.updateMany).toHaveBeenLastCalledWith({ where: { id_recording: 7, status: 'recording' }, data: { last_chunk_at: expect.any(Date) } });
  });
});

describe('summary to the agent', () => {
  const ready = { ...base, status: 'ready', duration_ms: 60_000, transcript: { text: 'Hola', segments_json: '[{"start":0,"end":1,"text":"Hola"}]', model: 'whisperkit' } };

  it('publishes once, as the person who recorded, with the transcript attached', async () => {
    m.prisma.meetingRecording.findUnique.mockResolvedValue(ready);
    m.prisma.user.findUnique.mockResolvedValue({ id: 'u1', email: 'ana@gsslatam.com', name: 'Ana', isActive: true });
    m.guardConversationForUser.mockResolvedValue(directGuard);
    m.upload.mockResolvedValue([{ file_name: 't.md', content_type: 'text/markdown', size_bytes: 10, onedrive_item_id: 'x', web_url: null }]);
    m.publicar.mockResolvedValue({ message: { id: 99 }, notifiedAgents: [] });
    await expect(postTranscriptToAgent(7)).resolves.toEqual({ posted: true, idMessage: 99 });
    const [guard, datos] = m.publicar.mock.calls[0];
    expect(guard).toBe(directGuard);
    expect(datos.body).toContain('[00:00] Hola');
    expect(datos.uploaded).toHaveLength(1);

    m.prisma.meetingRecording.updateMany.mockResolvedValueOnce({ count: 0 });
    await expect(postTranscriptToAgent(7)).resolves.toMatchObject({ posted: false });
    expect(m.publicar).toHaveBeenCalledTimes(1);
  });

  it('does not publish when the person lost access; publishes inline when OneDrive fails', async () => {
    m.prisma.meetingRecording.findUnique.mockResolvedValue(ready);
    m.prisma.user.findUnique.mockResolvedValue({ id: 'u1', email: 'ana@gsslatam.com', name: 'Ana', isActive: true });
    m.guardConversationForUser.mockResolvedValueOnce({ response: new Response(null, { status: 404 }) });
    await expect(postTranscriptToAgent(7)).resolves.toMatchObject({ posted: false });
    expect(m.publicar).not.toHaveBeenCalled();

    m.guardConversationForUser.mockResolvedValue(directGuard);
    m.upload.mockRejectedValue(new Error('graph down'));
    m.publicar.mockResolvedValue({ message: { id: 100 }, notifiedAgents: [] });
    await expect(postTranscriptToAgent(7)).resolves.toEqual({ posted: true, idMessage: 100 });
    expect(m.publicar.mock.calls[0][1].uploaded).toEqual([]);
  });
});
