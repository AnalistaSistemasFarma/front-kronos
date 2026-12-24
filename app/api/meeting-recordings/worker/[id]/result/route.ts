import { NextResponse } from 'next/server';
import { NO_STORE, jsonNoStore, readJsonBody } from '../../../../../../lib/chat/http';
import { checkWorkerAuth } from '../../../../../../lib/meeting-recorder/worker-auth';
import { closeSilentJob, completeJob, failJob, postTranscriptToAgent } from '../../../../../../lib/meeting-recorder/service';
import { parseRecordingId, recorderErrorResponse } from '../../../../../../lib/meeting-recorder/http';
import { MAX_TRANSCRIPT_CHARS, isSilentTranscript, sanitizeSegments } from '../../../../../../lib/meeting-recorder/rules';

/**
 * POST /api/meeting-recordings/worker/7/result
 *   { text, segments: [{ start, end, text }], model, processingMs }   → «listo» + transcript to the agent
 *   { silent: true }                                                 → «error» + notice, no summary request
 *   { error: "..." }                                                  → retry (up to 3) or «error»
 */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = checkWorkerAuth(request.headers);
  if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status, headers: NO_STORE });
  try {
    const id = parseRecordingId((await params).id);
    const body = await readJsonBody(request);
    if (!body) return NextResponse.json({ error: 'JSON inválido' }, { status: 400, headers: NO_STORE });
    if (typeof body.error === 'string') {
      await failJob(id, auth.workerId, body.error);
      return jsonNoStore({ ok: true });
    }
    const segments = sanitizeSegments(body.segments);
    const text = typeof body.text === 'string' && body.text.trim() ? body.text.trim() : segments.map((s) => s.text).join(' ');
    if (text.length > MAX_TRANSCRIPT_CHARS) return NextResponse.json({ error: 'Transcripción demasiado larga' }, { status: 413, headers: NO_STORE });
    // Workers before 2026-12-23 do not measure the audio: recognize what Whisper writes on silence.
    if (body.silent === true || isSilentTranscript(text, segments)) {
      await closeSilentJob(id, auth.workerId);
      return jsonNoStore({ ok: true, summaryPosted: false, reason: 'La grabación no tiene sonido.' });
    }
    const processing = Number(body.processingMs);
    await completeJob(id, auth.workerId, {
      text,
      segments,
      model: typeof body.model === 'string' ? body.model : null,
      processingMs: Number.isFinite(processing) ? Math.round(processing) : null,
      language: 'es',
    });
    let summary: { posted: boolean; reason?: string } = { posted: false };
    try {
      summary = await postTranscriptToAgent(id);
    } catch (error) {
      console.error('[meeting-recorder] posting the transcript to the agent failed:', error);
      summary = { posted: false, reason: 'No se pudo publicar en la conversación; quien grabó puede reintentarlo.' };
    }
    return jsonNoStore({ ok: true, summaryPosted: summary.posted, reason: summary.reason ?? null });
  } catch (error) {
    return recorderErrorResponse('worker result', error);
  }
}
