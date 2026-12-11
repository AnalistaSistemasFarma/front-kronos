import 'server-only';
import { NextResponse } from 'next/server';
import { NO_STORE, resolveSessionUser, unauthorized } from '../chat/http';
import { MeetingRecorderError } from './service';

/** Error → JSON response (known errors keep their status; the rest is a logged 500). */
export function recorderErrorResponse(context: string, error: unknown): NextResponse {
  if (error instanceof MeetingRecorderError) {
    return NextResponse.json({ error: error.message }, { status: error.status, headers: NO_STORE });
  }
  console.error(`[meeting-recorder] ${context}:`, error);
  return NextResponse.json({ error: 'No se pudo completar la operación.' }, { status: 500, headers: NO_STORE });
}

export function parseRecordingId(raw: string): number {
  if (!/^\d{1,9}$/.test(raw)) throw new MeetingRecorderError('Grabación no encontrada.', 404);
  return Number(raw);
}

export async function sessionUserOr401() {
  const user = await resolveSessionUser();
  return user ? { user } : { response: unauthorized() };
}
