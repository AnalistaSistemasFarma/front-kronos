import { NextRequest, NextResponse } from 'next/server';
import { NO_STORE } from '../../../../../../lib/chat/http';
import { checkWorkerAuth } from '../../../../../../lib/meeting-recorder/worker-auth';
import { assertJobOfWorker } from '../../../../../../lib/meeting-recorder/service';
import { segmentStream } from '../../../../../../lib/meeting-recorder/storage';
import { parseRecordingId, recorderErrorResponse } from '../../../../../../lib/meeting-recorder/http';
import { MAX_SEGMENTS, parseIndex } from '../../../../../../lib/meeting-recorder/rules';

/** GET /api/meeting-recordings/worker/7/audio?segment=0 → the segment's audio (chunks concatenated). */
export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = checkWorkerAuth(request.headers);
  if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status, headers: NO_STORE });
  try {
    const id = parseRecordingId((await params).id);
    const segment = parseIndex(request.nextUrl.searchParams.get('segment'), MAX_SEGMENTS - 1);
    if (segment === null) return NextResponse.json({ error: 'segment inválido' }, { status: 400, headers: NO_STORE });
    await assertJobOfWorker(id, auth.workerId);
    const audio = await segmentStream(id, segment);
    if (!audio) return NextResponse.json({ error: 'Segmento sin audio' }, { status: 404, headers: NO_STORE });
    return new NextResponse(audio.stream, {
      status: 200,
      headers: { ...NO_STORE, 'Content-Type': 'application/octet-stream', 'Content-Length': String(audio.size) },
    });
  } catch (error) {
    return recorderErrorResponse('worker audio', error);
  }
}
