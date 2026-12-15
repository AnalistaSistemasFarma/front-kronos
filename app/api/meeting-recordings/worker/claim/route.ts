import { NextResponse } from 'next/server';
import { NO_STORE, jsonNoStore } from '../../../../../lib/chat/http';
import { checkWorkerAuth } from '../../../../../lib/meeting-recorder/worker-auth';
import { claimNextJob } from '../../../../../lib/meeting-recorder/service';
import { recorderErrorResponse } from '../../../../../lib/meeting-recorder/http';

/**
 * POST /api/meeting-recordings/worker/claim → { job } or { job: null }
 * Pull model: the self-hosted Whisper worker polls; no inbound port anywhere. Bearer token.
 */
export async function POST(request: Request) {
  const auth = checkWorkerAuth(request.headers);
  if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status, headers: NO_STORE });
  try {
    return jsonNoStore({ job: await claimNextJob(auth.workerId) });
  } catch (error) {
    return recorderErrorResponse('worker claim', error);
  }
}
