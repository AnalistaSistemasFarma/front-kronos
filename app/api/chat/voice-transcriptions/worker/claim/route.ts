import { NextRequest, NextResponse } from 'next/server';
import { NO_STORE, jsonNoStore } from '../../../../../../lib/chat/http';
import { checkWorkerAuth } from '../../../../../../lib/meeting-recorder/worker-auth';
import { claimVoiceJob } from '../../../../../../lib/chat/voice-transcription-queue';
import { isWorkerTranscriptionEnabled } from '../../../../../../lib/chat/voice-transcription';
import { parseClaimWait, voiceJobErrorResponse } from '../../../../../../lib/chat/voice-transcription-http';

export const dynamic = 'force-dynamic';

/** How often the long-poll looks at the queue. */
const TICK_MS = 1_000;

/**
 * POST /api/chat/voice-transcriptions/worker/claim?wait=20 → { job } or { job: null }
 *
 * The self-hosted Whisper worker (scripts/meeting-transcriber/worker.mjs) asks for the next chat voice
 * note. Long-poll: with `wait` it keeps checking every second and answers as soon as there is one, so a
 * note is picked up in about a second without the worker hammering the server. Bearer
 * MEETING_TRANSCRIBER_TOKEN (the same worker and token as «Grabar reunión»).
 */
export async function POST(request: NextRequest) {
  const auth = checkWorkerAuth(request.headers);
  if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status, headers: NO_STORE });
  // Feature off: the worker gets an empty answer and goes on with meetings.
  if (!isWorkerTranscriptionEnabled()) return jsonNoStore({ job: null, enabled: false });
  try {
    const deadline = Date.now() + parseClaimWait(request.nextUrl.searchParams.get('wait')) * 1000;
    let job = await claimVoiceJob(auth.workerId);
    while (!job && Date.now() < deadline && !request.signal.aborted) {
      await new Promise((resolve) => setTimeout(resolve, Math.min(TICK_MS, Math.max(0, deadline - Date.now()))));
      if (request.signal.aborted) break;
      job = await claimVoiceJob(auth.workerId);
    }
    return jsonNoStore({ job, enabled: true });
  } catch (error) {
    return voiceJobErrorResponse('worker claim', error);
  }
}
