import { jsonNoStore } from '../../../../../lib/chat/http';
import { keepRecordingAlive, loadRecordingForUser } from '../../../../../lib/meeting-recorder/service';
import { parseRecordingId, recorderErrorResponse, sessionUserOr401 } from '../../../../../lib/meeting-recorder/http';

/**
 * POST /api/meeting-recordings/7/keepalive → { alive }: the page is still recording but uploads nothing
 * (paused, or recovering the microphone). Only who recorded.
 */
export async function POST(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const s = await sessionUserOr401();
    if ('response' in s) return s.response;
    const { recording } = await loadRecordingForUser(s.user, parseRecordingId((await params).id), { ownerOnly: true });
    return jsonNoStore({ alive: await keepRecordingAlive(recording) });
  } catch (error) {
    return recorderErrorResponse('POST keepalive', error);
  }
}
