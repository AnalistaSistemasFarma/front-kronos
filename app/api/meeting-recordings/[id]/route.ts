import { jsonNoStore } from '../../../../lib/chat/http';
import { deleteRecording, dtoOf, loadRecordingForUser, recordingDetail } from '../../../../lib/meeting-recorder/service';
import { parseRecordingId, recorderErrorResponse, sessionUserOr401 } from '../../../../lib/meeting-recorder/http';

/**
 *   GET    /api/meeting-recordings/7   status + transcript (anyone with access to the thread)
 *   DELETE /api/meeting-recordings/7   only who recorded: discards a live recording (audio deleted now) or
 *                                      hides a finished meeting for everyone; 409 while transcribing
 */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const s = await sessionUserOr401();
    if ('response' in s) return s.response;
    const { recording } = await loadRecordingForUser(s.user, parseRecordingId((await params).id));
    return jsonNoStore({ recording: await recordingDetail(recording, s.user.id) });
  } catch (error) {
    return recorderErrorResponse('GET detail', error);
  }
}

export async function DELETE(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const s = await sessionUserOr401();
    if ('response' in s) return s.response;
    const { recording } = await loadRecordingForUser(s.user, parseRecordingId((await params).id), { ownerOnly: true });
    const updated = await deleteRecording(recording, s.user.id);
    return jsonNoStore({ recording: dtoOf(updated, s.user.id) });
  } catch (error) {
    return recorderErrorResponse('DELETE recording', error);
  }
}
