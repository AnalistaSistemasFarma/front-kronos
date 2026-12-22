import { jsonNoStore } from '../../../../../lib/chat/http';
import { loadRecordingForUser, setRecordingDismissed } from '../../../../../lib/meeting-recorder/service';
import { parseRecordingId, recorderErrorResponse, sessionUserOr401 } from '../../../../../lib/meeting-recorder/http';

/**
 * Pinned area of the chat, only for the person of the session (nothing is deleted):
 *   PUT    /api/meeting-recordings/7/dismissal   «Quitar del chat»
 *   DELETE /api/meeting-recordings/7/dismissal   «Mostrar en el chat»
 * Anyone with access to the thread; 409 for a live recording (it always stays visible).
 */
async function apply(params: Promise<{ id: string }>, dismissed: boolean) {
  try {
    const s = await sessionUserOr401();
    if ('response' in s) return s.response;
    const { recording } = await loadRecordingForUser(s.user, parseRecordingId((await params).id));
    await setRecordingDismissed(recording, s.user.id, dismissed);
    return jsonNoStore({ dismissed });
  } catch (error) {
    return recorderErrorResponse('dismissal', error);
  }
}

export async function PUT(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  return apply(params, true);
}

export async function DELETE(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  return apply(params, false);
}
