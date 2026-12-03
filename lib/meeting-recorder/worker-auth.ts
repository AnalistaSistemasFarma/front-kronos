import 'server-only';
import { createHash, timingSafeEqual } from 'node:crypto';

/**
 * Authentication of the transcription WORKER (pull model, 2026-12-03).
 *
 * The worker runs on a fleet Mac and polls SynerLink over HTTPS: no inbound port is opened anywhere.
 *
 *   MEETING_TRANSCRIBER_TOKEN   shared secret (>= 32 chars). Not set = the worker API answers 503.
 *
 * The worker sends `Authorization: Bearer <token>` and `X-Worker-Id: <name>`. The comparison is in
 * constant time over SHA-256 digests (equal length, no early exit). The token is never logged.
 */
export const MIN_TOKEN_CHARS = 32;

function digest(value: string): Buffer {
  return createHash('sha256').update(value, 'utf8').digest();
}

export type WorkerAuth = { ok: true; workerId: string } | { ok: false; status: 401 | 503; error: string };

export function checkWorkerAuth(headers: Headers, env: Record<string, string | undefined> = process.env): WorkerAuth {
  const expected = String(env.MEETING_TRANSCRIBER_TOKEN ?? '').trim();
  if (expected.length < MIN_TOKEN_CHARS) return { ok: false, status: 503, error: 'Transcriptor no configurado.' };
  const header = headers.get('authorization') ?? '';
  const match = /^Bearer\s+(\S+)$/i.exec(header.trim());
  if (!match || !timingSafeEqual(digest(match[1]), digest(expected))) return { ok: false, status: 401, error: 'No autorizado' };
  const rawId = (headers.get('x-worker-id') ?? '').trim();
  const workerId = /^[A-Za-z0-9._-]{1,100}$/.test(rawId) ? rawId : 'worker';
  return { ok: true, workerId };
}
