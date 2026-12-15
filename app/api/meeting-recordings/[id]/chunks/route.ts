import { NextRequest } from 'next/server';
import { badRequest, jsonNoStore, payloadTooLarge } from '../../../../../lib/chat/http';
import { appendChunk, loadRecordingForUser } from '../../../../../lib/meeting-recorder/service';
import { parseRecordingId, recorderErrorResponse, sessionUserOr401 } from '../../../../../lib/meeting-recorder/http';
import { MAX_CHUNK_BYTES, MAX_CHUNKS_PER_SEGMENT, MAX_SEGMENTS, parseIndex } from '../../../../../lib/meeting-recorder/rules';

/**
 *   PUT /api/meeting-recordings/7/chunks?segment=0&seq=3   (body: the raw audio bytes)
 *
 * Only who recorded, only while «recording». Idempotent per (segment, seq): the browser retries a
 * chunk after a network cut and the server answers 200 { duplicate: true } if it already had it.
 */
export async function PUT(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const s = await sessionUserOr401();
    if ('response' in s) return s.response;
    const segment = parseIndex(request.nextUrl.searchParams.get('segment'), MAX_SEGMENTS - 1);
    const seq = parseIndex(request.nextUrl.searchParams.get('seq'), MAX_CHUNKS_PER_SEGMENT - 1);
    if (segment === null || seq === null) return badRequest('Parámetros segment y seq inválidos.');
    const declared = Number(request.headers.get('content-length') ?? '0');
    if (declared > MAX_CHUNK_BYTES) return payloadTooLarge('El fragmento de audio es demasiado grande.');
    const { recording } = await loadRecordingForUser(s.user, parseRecordingId((await params).id), { ownerOnly: true });
    const bytes = new Uint8Array(await request.arrayBuffer());
    if (bytes.byteLength === 0) return badRequest('El fragmento de audio llegó vacío.');
    if (bytes.byteLength > MAX_CHUNK_BYTES) return payloadTooLarge('El fragmento de audio es demasiado grande.');
    const r = await appendChunk(recording, segment, seq, bytes);
    return jsonNoStore({ ok: true, duplicate: r.duplicate });
  } catch (error) {
    return recorderErrorResponse('PUT chunk', error);
  }
}
