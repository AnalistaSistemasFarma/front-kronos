import { jsonNoStore } from '../../../../../lib/chat/http';
import { MeetingRecorderError, dtoOf, loadRecordingForUser, nextSegment } from '../../../../../lib/meeting-recorder/service';
import { parseRecordingId, recorderErrorResponse, sessionUserOr401 } from '../../../../../lib/meeting-recorder/http';
import { MAX_SEGMENTS, estimateRecordedMs } from '../../../../../lib/meeting-recorder/rules';

/**
 * POST /api/meeting-recordings/7/resume → { segment, recordedMs }: continue a recording after a reload or a
 * closed tab. The browser starts a NEW MediaRecorder, so its chunks form a new segment.
 */
export async function POST(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const s = await sessionUserOr401();
    if ('response' in s) return s.response;
    const { recording } = await loadRecordingForUser(s.user, parseRecordingId((await params).id), { ownerOnly: true });
    if (recording.status !== 'recording') throw new MeetingRecorderError('La grabación ya terminó: no se puede continuar.', 409);
    const segment = await nextSegment(recording.id_recording);
    if (segment >= MAX_SEGMENTS) throw new MeetingRecorderError('La grabación se reanudó demasiadas veces.', 409);
    return jsonNoStore({ recording: dtoOf(recording, s.user.id), segment, recordedMs: estimateRecordedMs(recording, new Date()) });
  } catch (error) {
    return recorderErrorResponse('POST resume', error);
  }
}
