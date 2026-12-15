import { jsonNoStore } from '../../../../../lib/chat/http';
import { MeetingRecorderError, loadRecordingForUser, postTranscriptToAgent } from '../../../../../lib/meeting-recorder/service';
import { parseRecordingId, recorderErrorResponse, sessionUserOr401 } from '../../../../../lib/meeting-recorder/http';

/**
 * POST /api/meeting-recordings/7/summary → hands the transcript to the thread's agent (normally done
 * on its own when the worker finishes; this is the manual retry). Only who recorded.
 */
export async function POST(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const s = await sessionUserOr401();
    if ('response' in s) return s.response;
    const { recording } = await loadRecordingForUser(s.user, parseRecordingId((await params).id), { ownerOnly: true });
    const r = await postTranscriptToAgent(recording.id_recording);
    if (!r.posted && r.idMessage === null) throw new MeetingRecorderError(r.reason ?? 'No se pudo enviar al asistente.', 409);
    return jsonNoStore(r);
  } catch (error) {
    return recorderErrorResponse('POST summary', error);
  }
}
