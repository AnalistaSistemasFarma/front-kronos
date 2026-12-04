import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

// Routes of the self-hosted voice note transcription (2026-12-04): worker token, long-poll claim,
// result, audio, and the bubble's status route behind the chat gate.

const m = vi.hoisted(() => ({
  claimVoiceJob: vi.fn(),
  completeVoiceJob: vi.fn(),
  failVoiceJob: vi.fn(),
  voiceJobAudioItem: vi.fn(),
  voiceTranscriptState: vi.fn(),
  downloadChatAttachment: vi.fn(),
  resolveSessionUser: vi.fn(),
  guardConversation: vi.fn(),
  findUnique: vi.fn(),
}));

vi.mock('../../../../../lib/chat/voice-transcription-queue', () => {
  class VoiceJobError extends Error {
    constructor(message: string, public status: number) {
      super(message);
    }
  }
  return {
    VoiceJobError,
    claimVoiceJob: m.claimVoiceJob,
    completeVoiceJob: m.completeVoiceJob,
    failVoiceJob: m.failVoiceJob,
    voiceJobAudioItem: m.voiceJobAudioItem,
    voiceTranscriptState: m.voiceTranscriptState,
  };
});
vi.mock('../../../../../lib/chat/attachmentStorage', () => ({ downloadChatAttachment: m.downloadChatAttachment }));
vi.mock('../../../../../lib/prisma', () => ({ prisma: { chatMessage: { findUnique: m.findUnique } } }));
vi.mock('../../../../../lib/chat/http', () => {
  const NO_STORE = { 'Cache-Control': 'no-store, max-age=0' };
  const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json', ...NO_STORE } });
  return {
    NO_STORE,
    jsonNoStore: (data: unknown, init?: { status?: number }) => json(data, init?.status ?? 200),
    unauthorized: () => json({ error: 'No autorizado' }, 401),
    serverError: () => json({ error: 'x' }, 500),
    readJsonBody: async (r: Request) => r.json().catch(() => null),
    resolveSessionUser: m.resolveSessionUser,
    guardConversation: m.guardConversation,
  };
});

import { POST as claimPOST } from '../worker/claim/route';
import { POST as resultPOST } from '../worker/[id]/result/route';
import { GET as audioGET } from '../worker/[id]/audio/route';
import { GET as statusGET } from '../[messageId]/route';

const TOKEN = 'k'.repeat(40);
const auth = { Authorization: `Bearer ${TOKEN}`, 'X-Worker-Id': 'horus-pruebas' };
const params = (id: string) => ({ params: Promise.resolve({ id }) });

beforeEach(() => {
  vi.clearAllMocks();
  process.env.MEETING_TRANSCRIBER_TOKEN = TOKEN;
  process.env.CHAT_VOICE_STT_PROVIDER = 'whisper-local';
});

describe('worker routes', () => {
  it('reject a wrong token and answer 503 without one', async () => {
    const bad = await claimPOST(new NextRequest('http://x/api/chat/voice-transcriptions/worker/claim', { method: 'POST', headers: { Authorization: 'Bearer nope' } }));
    expect(bad.status).toBe(401);
    delete process.env.MEETING_TRANSCRIBER_TOKEN;
    const off = await claimPOST(new NextRequest('http://x/api/chat/voice-transcriptions/worker/claim', { method: 'POST', headers: auth }));
    expect(off.status).toBe(503);
    expect(m.claimVoiceJob).not.toHaveBeenCalled();
  });

  it('claim answers enabled:false when the feature is off', async () => {
    process.env.CHAT_VOICE_STT_PROVIDER = '';
    const res = await claimPOST(new NextRequest('http://x/api/chat/voice-transcriptions/worker/claim?wait=20', { method: 'POST', headers: auth }));
    expect(await res.json()).toEqual({ job: null, enabled: false });
    expect(m.claimVoiceJob).not.toHaveBeenCalled();
  });

  it('claim long-polls until a note arrives', async () => {
    m.claimVoiceJob.mockResolvedValueOnce(null).mockResolvedValueOnce({ id: 5, kind: 'voice-note' });
    const res = await claimPOST(new NextRequest('http://x/api/chat/voice-transcriptions/worker/claim?wait=3', { method: 'POST', headers: auth }));
    expect(await res.json()).toEqual({ job: { id: 5, kind: 'voice-note' }, enabled: true });
    expect(m.claimVoiceJob).toHaveBeenCalledTimes(2);
    expect(m.claimVoiceJob).toHaveBeenCalledWith('horus-pruebas');
  });

  it('claim without wait answers at once', async () => {
    m.claimVoiceJob.mockResolvedValue(null);
    const res = await claimPOST(new NextRequest('http://x/api/chat/voice-transcriptions/worker/claim', { method: 'POST', headers: auth }));
    expect(await res.json()).toEqual({ job: null, enabled: true });
    expect(m.claimVoiceJob).toHaveBeenCalledTimes(1);
  });

  it('result saves the text, or reports the failure', async () => {
    m.completeVoiceJob.mockResolvedValue({ status: 'done', idNotice: null });
    const ok = await resultPOST(
      new Request('http://x', { method: 'POST', headers: { ...auth, 'Content-Type': 'application/json' }, body: JSON.stringify({ text: 'Hola', model: 'whisperkit', processingMs: 2100.4 }) }),
      params('5')
    );
    expect(await ok.json()).toEqual({ ok: true, status: 'done', lateNotice: false });
    expect(m.completeVoiceJob).toHaveBeenCalledWith(5, 'horus-pruebas', { text: 'Hola', model: 'whisperkit', processingMs: 2100 });

    await resultPOST(new Request('http://x', { method: 'POST', headers: auth, body: JSON.stringify({ error: 'ffmpeg' }) }), params('5'));
    expect(m.failVoiceJob).toHaveBeenCalledWith(5, 'horus-pruebas', 'ffmpeg');
  });

  it('result rejects bad ids and oversized text', async () => {
    const bad = await resultPOST(new Request('http://x', { method: 'POST', headers: auth, body: '{}' }), params('abc'));
    expect(bad.status).toBe(404);
    const big = await resultPOST(new Request('http://x', { method: 'POST', headers: auth, body: JSON.stringify({ text: 'a'.repeat(20_001) }) }), params('5'));
    expect(big.status).toBe(413);
  });

  it('audio streams the OneDrive file of a job this worker holds', async () => {
    m.voiceJobAudioItem.mockResolvedValue('ITEM');
    m.downloadChatAttachment.mockResolvedValue({ stream: new Blob(['abc']).stream(), contentLength: '3', status: 200, contentRange: null });
    const res = await audioGET(new NextRequest('http://x', { headers: auth }), params('5'));
    expect(res.status).toBe(200);
    expect(await res.text()).toBe('abc');
    expect(m.voiceJobAudioItem).toHaveBeenCalledWith(5, 'horus-pruebas');
  });
});

describe('bubble status route', () => {
  const ctx = (messageId: string) => ({ params: Promise.resolve({ messageId }) });

  it('requires a session', async () => {
    m.resolveSessionUser.mockResolvedValue(null);
    expect((await statusGET(new Request('http://x'), ctx('9'))).status).toBe(401);
    expect(m.findUnique).not.toHaveBeenCalled();
  });

  it('answers 404 for a conversation the person cannot open', async () => {
    m.resolveSessionUser.mockResolvedValue({ id: 'u1' });
    m.findUnique.mockResolvedValue({ id_conversation: 3 });
    m.guardConversation.mockResolvedValue({ response: new Response('{}', { status: 403 }) });
    expect((await statusGET(new Request('http://x'), ctx('9'))).status).toBe(404);
    expect(m.guardConversation).toHaveBeenCalledWith('3');
    expect(m.voiceTranscriptState).not.toHaveBeenCalled();
  });

  it('returns the state through the gate', async () => {
    m.resolveSessionUser.mockResolvedValue({ id: 'u1' });
    m.findUnique.mockResolvedValue({ id_conversation: 3 });
    m.guardConversation.mockResolvedValue({ conversationId: 3, kind: 'direct' });
    m.voiceTranscriptState.mockResolvedValue({ status: 'done', transcript: 'hola', stale: false });
    const res = await statusGET(new Request('http://x'), ctx('9'));
    expect(await res.json()).toEqual({ status: 'done', transcript: 'hola', stale: false });
  });
});
