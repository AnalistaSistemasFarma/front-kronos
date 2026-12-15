import 'server-only';
import { NextResponse } from 'next/server';
import { NO_STORE } from './http';
import { VoiceJobError } from './voice-transcription-queue';

/** Error → JSON response for the voice transcription worker routes. */
export function voiceJobErrorResponse(context: string, error: unknown): NextResponse {
  if (error instanceof VoiceJobError) {
    return NextResponse.json({ error: error.message }, { status: error.status, headers: NO_STORE });
  }
  console.error(`[chat/voice-transcription] ${context}:`, error);
  return NextResponse.json({ error: 'No se pudo completar la operación.' }, { status: 500, headers: NO_STORE });
}

/** Message id in the path, or a 404 error. */
export function parseVoiceJobId(raw: string): number {
  if (!/^\d{1,10}$/.test(raw) || Number(raw) <= 0 || Number(raw) > 2_147_483_647) {
    throw new VoiceJobError('Trabajo no encontrado.', 404);
  }
  return Number(raw);
}

/** Long-poll seconds asked by the worker (0..25). */
export function parseClaimWait(raw: string | null): number {
  const n = Number.parseInt(raw ?? '', 10);
  return Number.isFinite(n) ? Math.min(Math.max(n, 0), 25) : 0;
}
