import { jsonNoStore, readJsonBody } from '../../../../../lib/chat/http';
import { dtoOf, finishRecording, loadRecordingForUser } from '../../../../../lib/meeting-recorder/service';
import { parseRecordingId, recorderErrorResponse, sessionUserOr401 } from '../../../../../lib/meeting-recorder/http';

/** POST /api/meeting-recordings/7/finish { durationMs } → «pendiente» (queued for the worker). Only who recorded. */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const s = await sessionUserOr401();
    if ('response' in s) return s.response;
    const { recording } = await loadRecordingForUser(s.user, parseRecordingId((await params).id), { ownerOnly: true });
    const body = (await readJsonBody(request)) ?? {};
    const raw = Number(body.durationMs);
    const durationMs = Number.isFinite(raw) && raw > 0 ? raw : null;
    const updated = await finishRecording(recording, durationMs);
    return jsonNoStore({ recording: dtoOf(updated, s.user.id) });
  } catch (error) {
    return recorderErrorResponse('POST finish', error);
  }
}
