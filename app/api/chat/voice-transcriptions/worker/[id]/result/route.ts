import { NextResponse } from 'next/server';
import { NO_STORE, jsonNoStore, readJsonBody } from '../../../../../../../lib/chat/http';
import { checkWorkerAuth } from '../../../../../../../lib/meeting-recorder/worker-auth';
import { completeVoiceJob, failVoiceJob } from '../../../../../../../lib/chat/voice-transcription-queue';
import { parseVoiceJobId, voiceJobErrorResponse } from '../../../../../../../lib/chat/voice-transcription-http';

/** A 5-minute note is far below this; anything bigger is not a voice note transcript. */
const MAX_RESULT_CHARS = 20_000;

/**
 * POST /api/chat/voice-transcriptions/worker/<idMessage>/result
 *   { text, model, processingMs }  → transcript in the message (releases it to the agents)
 *   { error: "..." }               → retry (up to 3 attempts) or «sin transcripción»
 */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = checkWorkerAuth(request.headers);
  if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status, headers: NO_STORE });
  try {
    const id = parseVoiceJobId((await params).id);
    const body = await readJsonBody(request);
    if (!body) return NextResponse.json({ error: 'JSON inválido' }, { status: 400, headers: NO_STORE });
    if (typeof body.error === 'string') {
      await failVoiceJob(id, auth.workerId, body.error.slice(0, 500));
      return jsonNoStore({ ok: true });
    }
    const text = typeof body.text === 'string' ? body.text : '';
    if (text.length > MAX_RESULT_CHARS) return NextResponse.json({ error: 'Transcripción demasiado larga' }, { status: 413, headers: NO_STORE });
    const processing = Number(body.processingMs);
    const outcome = await completeVoiceJob(id, auth.workerId, {
      text,
      model: typeof body.model === 'string' ? body.model : null,
      processingMs: Number.isFinite(processing) ? Math.round(processing) : null,
    });
    return jsonNoStore({ ok: true, status: outcome.status, lateNotice: outcome.idNotice !== null });
  } catch (error) {
    return voiceJobErrorResponse('worker result', error);
  }
}
