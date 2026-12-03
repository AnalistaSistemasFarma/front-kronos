import { NextRequest } from 'next/server';
import { badRequest, jsonNoStore, readJsonBody } from '../../../lib/chat/http';
import { createRecording, dtoOf, gateThread, listRecordings } from '../../../lib/meeting-recorder/service';
import { recorderErrorResponse } from '../../../lib/meeting-recorder/http';
import { normalizeMeetingMime, normalizeMeetingTitle } from '../../../lib/meeting-recorder/rules';

/**
 * «Grabar reunión» (2026-12-03).
 *
 *   GET  /api/meeting-recordings?conversationId=12   recordings of the thread (status, no transcript)
 *   POST /api/meeting-recordings                     { conversationId, title?, mimeType, withMeetingAudio }
 *
 * Gate: guardConversation (session + membership + current permission). Only direct agent threads and
 * writable project threads can record.
 */
export async function GET(request: NextRequest) {
  try {
    const raw = request.nextUrl.searchParams.get('conversationId') ?? '';
    const gate = await gateThread(raw);
    if ('response' in gate) return gate.response;
    const recordings = await listRecordings(gate.guard);
    return jsonNoStore({ recordings });
  } catch (error) {
    return recorderErrorResponse('GET list', error);
  }
}

export async function POST(request: NextRequest) {
  try {
    const body = await readJsonBody(request);
    if (!body) return badRequest('El cuerpo debe ser un objeto JSON.');
    const gate = await gateThread(String(body.conversationId ?? ''));
    if ('response' in gate) return gate.response;
    const mimeType = normalizeMeetingMime(body.mimeType);
    if (!mimeType) return badRequest('Formato de audio no admitido (use WebM/Opus o MP4/AAC).');
    const recording = await createRecording(gate.guard, {
      title: normalizeMeetingTitle(body.title),
      mimeType,
      withMeetingAudio: body.withMeetingAudio === true,
    });
    return jsonNoStore({ recording: dtoOf(recording, gate.guard.user.id), segment: 0 }, { status: 201 });
  } catch (error) {
    return recorderErrorResponse('POST create', error);
  }
}
