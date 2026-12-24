import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

// Routes of «Grabar reunión»: session gate, owner-only actions, chunk limits and worker token.

const m = vi.hoisted(() => ({
  resolveSessionUser: vi.fn(),
  gateThread: vi.fn(),
  createRecording: vi.fn(),
  listRecordings: vi.fn(),
  loadRecordingForUser: vi.fn(),
  deleteRecording: vi.fn(),
  setRecordingDismissed: vi.fn(),
  appendChunk: vi.fn(),
  claimNextJob: vi.fn(),
  completeJob: vi.fn(),
  closeSilentJob: vi.fn(),
  keepRecordingAlive: vi.fn(),
  failJob: vi.fn(),
  postTranscriptToAgent: vi.fn(),
}));

vi.mock('../../../../lib/chat/http', () => {
  const NO_STORE = { 'Cache-Control': 'no-store, max-age=0' };
  const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json', ...NO_STORE } });
  return {
    NO_STORE,
    jsonNoStore: (data: unknown, init?: { status?: number }) => json(data, init?.status ?? 200),
    badRequest: (msg: string) => json({ error: msg }, 400),
    payloadTooLarge: (msg: string) => json({ error: msg }, 413),
    unauthorized: () => json({ error: 'No autorizado' }, 401),
    readJsonBody: async (r: Request) => r.json().catch(() => null),
    resolveSessionUser: m.resolveSessionUser,
  };
});
vi.mock('../../../../lib/meeting-recorder/service', async () => {
  class MeetingRecorderError extends Error {
    constructor(message: string, public status: number) {
      super(message);
    }
  }
  return {
    MeetingRecorderError,
    gateThread: m.gateThread,
    createRecording: m.createRecording,
    listRecordings: m.listRecordings,
    loadRecordingForUser: m.loadRecordingForUser,
    appendChunk: m.appendChunk,
    claimNextJob: m.claimNextJob,
    completeJob: m.completeJob,
    closeSilentJob: m.closeSilentJob,
    keepRecordingAlive: m.keepRecordingAlive,
    failJob: m.failJob,
    postTranscriptToAgent: m.postTranscriptToAgent,
    dtoOf: (r: { id_recording: number }) => ({ id: r.id_recording }),
    assertJobOfWorker: vi.fn(),
    nextSegment: vi.fn(),
    finishRecording: vi.fn(),
    deleteRecording: m.deleteRecording,
    setRecordingDismissed: m.setRecordingDismissed,
    recordingDetail: vi.fn(),
  };
});

import { GET as listGET, POST as createPOST } from '../route';
import { DELETE as recordingDELETE } from '../[id]/route';
import { DELETE as showDELETE, PUT as dismissPUT } from '../[id]/dismissal/route';
import { MeetingRecorderError } from '../../../../lib/meeting-recorder/service';
import { POST as keepalivePOST } from '../[id]/keepalive/route';
import { PUT as chunkPUT } from '../[id]/chunks/route';
import { POST as claimPOST } from '../worker/claim/route';
import { POST as resultPOST } from '../worker/[id]/result/route';

const TOKEN = 'k'.repeat(40);
const user = { id: 'u1', email: 'ana@gsslatam.com' };
const params = (id: string) => ({ params: Promise.resolve({ id }) });

beforeEach(() => {
  vi.clearAllMocks();
  process.env.MEETING_TRANSCRIBER_TOKEN = TOKEN;
});

describe('browser routes', () => {
  it('list goes through the chat gate (404 from the gate is returned as is)', async () => {
    m.gateThread.mockResolvedValue({ response: new Response('{}', { status: 404 }) });
    const res = await listGET(new NextRequest('http://x/api/meeting-recordings?conversationId=9'));
    expect(res.status).toBe(404);
    expect(m.gateThread).toHaveBeenCalledWith('9');
    expect(m.listRecordings).not.toHaveBeenCalled();
  });

  it('create validates the audio format and returns 201', async () => {
    m.gateThread.mockResolvedValue({ guard: { user, conversationId: 12, kind: 'direct' } });
    const bad = await createPOST(new NextRequest('http://x/api/meeting-recordings', { method: 'POST', body: JSON.stringify({ conversationId: 12, mimeType: 'text/html' }) }));
    expect(bad.status).toBe(400);
    m.createRecording.mockResolvedValue({ id_recording: 7 });
    const ok = await createPOST(new NextRequest('http://x/api/meeting-recordings', { method: 'POST', body: JSON.stringify({ conversationId: 12, mimeType: 'audio/webm;codecs=opus', withMeetingAudio: true }) }));
    expect(ok.status).toBe(201);
    expect(m.createRecording).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ mimeType: 'audio/webm', withMeetingAudio: true }));
  });

  it('chunk upload: 401 without session, 400 bad indexes, owner-only load, stores bytes', async () => {
    m.resolveSessionUser.mockResolvedValue(null);
    const r1 = (await chunkPUT(new NextRequest('http://x/api/meeting-recordings/7/chunks?segment=0&seq=0', { method: 'PUT', body: new Uint8Array([1]) }), params('7'))) as Response;
    expect(r1.status).toBe(401);

    m.resolveSessionUser.mockResolvedValue(user);
    const r2 = (await chunkPUT(new NextRequest('http://x/api/meeting-recordings/7/chunks?segment=a&seq=0', { method: 'PUT', body: new Uint8Array([1]) }), params('7'))) as Response;
    expect(r2.status).toBe(400);

    m.loadRecordingForUser.mockResolvedValue({ recording: { id_recording: 7 } });
    m.appendChunk.mockResolvedValue({ duplicate: false });
    const r3 = (await chunkPUT(new NextRequest('http://x/api/meeting-recordings/7/chunks?segment=0&seq=2', { method: 'PUT', body: new Uint8Array([1, 2]) }), params('7'))) as Response;
    expect(r3.status).toBe(200);
    expect(m.loadRecordingForUser).toHaveBeenCalledWith(user, 7, { ownerOnly: true });
    expect(m.appendChunk).toHaveBeenCalledWith({ id_recording: 7 }, 0, 2, expect.any(Uint8Array));
  });

  it('chunk upload rejects oversized bodies (413)', async () => {
    m.resolveSessionUser.mockResolvedValue(user);
    const res = (await chunkPUT(
      new NextRequest('http://x/api/meeting-recordings/7/chunks?segment=0&seq=0', { method: 'PUT', body: new Uint8Array([1]), headers: { 'content-length': String(9 * 1024 * 1024) } }),
      params('7')
    )) as Response;
    expect(res.status).toBe(413);
  });
});

describe('delete and remove from the chat', () => {
  const call = async (handler: typeof recordingDELETE | typeof dismissPUT) => (await handler(new Request('http://x/api/meeting-recordings/7'), params('7'))) as Response;

  it('401 without session', async () => {
    m.resolveSessionUser.mockResolvedValue(null);
    expect((await call(recordingDELETE)).status).toBe(401);
    expect((await call(dismissPUT)).status).toBe(401);
  });

  it('delete is owner-only: another participant gets 403 and nothing is deleted', async () => {
    m.resolveSessionUser.mockResolvedValue({ id: 'u2', email: 'x@gsslatam.com' });
    m.loadRecordingForUser.mockRejectedValue(new MeetingRecorderError('Solo quien grabó la reunión puede hacer esto.', 403));
    const res = await call(recordingDELETE);
    expect(res.status).toBe(403);
    expect(m.loadRecordingForUser).toHaveBeenCalledWith(expect.objectContaining({ id: 'u2' }), 7, { ownerOnly: true });
    expect(m.deleteRecording).not.toHaveBeenCalled();
  });

  it('any participant can remove it from their own chat and show it again', async () => {
    const other = { id: 'u2', email: 'x@gsslatam.com' };
    m.resolveSessionUser.mockResolvedValue(other);
    m.loadRecordingForUser.mockResolvedValue({ recording: { id_recording: 7 } });
    expect(await (await call(dismissPUT)).json()).toEqual({ dismissed: true });
    expect(m.loadRecordingForUser).toHaveBeenCalledWith(other, 7);
    expect(m.setRecordingDismissed).toHaveBeenLastCalledWith({ id_recording: 7 }, 'u2', true);
    expect(await (await call(showDELETE)).json()).toEqual({ dismissed: false });
    expect(m.setRecordingDismissed).toHaveBeenLastCalledWith({ id_recording: 7 }, 'u2', false);
  });
});

describe('keepalive', () => {
  it('needs a session and is owner-only', async () => {
    m.resolveSessionUser.mockResolvedValue(null);
    expect(((await keepalivePOST(new Request('http://x'), params('7'))) as Response).status).toBe(401);
    m.resolveSessionUser.mockResolvedValue(user);
    m.loadRecordingForUser.mockResolvedValue({ recording: { id_recording: 7 } });
    m.keepRecordingAlive.mockResolvedValue(true);
    expect(await ((await keepalivePOST(new Request('http://x'), params('7'))) as Response).json()).toEqual({ alive: true });
    expect(m.loadRecordingForUser).toHaveBeenCalledWith(user, 7, { ownerOnly: true });
  });
});

describe('worker routes', () => {
  const auth = { authorization: `Bearer ${TOKEN}`, 'x-worker-id': 'horus' };

  it('claim needs the token', async () => {
    const res = await claimPOST(new Request('http://x/api/meeting-recordings/worker/claim', { method: 'POST' }));
    expect(res.status).toBe(401);
    m.claimNextJob.mockResolvedValue(null);
    const ok = await claimPOST(new Request('http://x/api/meeting-recordings/worker/claim', { method: 'POST', headers: auth }));
    expect(ok.status).toBe(200);
    expect(await ok.json()).toEqual({ job: null });
    expect(m.claimNextJob).toHaveBeenCalledWith('horus');
  });

  it('result stores the transcript and hands it to the agent; an error is reported as failure', async () => {
    m.postTranscriptToAgent.mockResolvedValue({ posted: true, idMessage: 5 });
    const res = await resultPOST(
      new Request('http://x/api/meeting-recordings/worker/7/result', {
        method: 'POST',
        headers: auth,
        body: JSON.stringify({ text: 'Hola', segments: [{ start: 0, end: 1, text: 'Hola' }], model: 'whisperkit', processingMs: 1200 }),
      }),
      params('7')
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ ok: true, summaryPosted: true });
    expect(m.completeJob).toHaveBeenCalledWith(7, 'horus', expect.objectContaining({ text: 'Hola', language: 'es' }));

    m.completeJob.mockClear();
    m.postTranscriptToAgent.mockClear();
    const thanks = [0, 30, 60].map((start) => ({ start, end: start + 30, text: 'Gracias.' }));
    for (const body of [{ silent: true }, { text: 'Gracias. Gracias. Gracias.', segments: thanks }]) {
      const silent = await resultPOST(new Request('http://x/api/meeting-recordings/worker/7/result', { method: 'POST', headers: auth, body: JSON.stringify(body) }), params('7'));
      expect(await silent.json()).toMatchObject({ ok: true, summaryPosted: false });
    }
    expect(m.closeSilentJob).toHaveBeenCalledTimes(2);
    expect(m.completeJob).not.toHaveBeenCalled();
    expect(m.postTranscriptToAgent).not.toHaveBeenCalled();

    await resultPOST(new Request('http://x/api/meeting-recordings/worker/7/result', { method: 'POST', headers: auth, body: JSON.stringify({ error: 'ffmpeg' }) }), params('7'));
    expect(m.failJob).toHaveBeenCalledWith(7, 'horus', 'ffmpeg');
  });
});
