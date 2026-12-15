import { prisma } from '../../../../../lib/prisma';
import { guardConversation, jsonNoStore, resolveSessionUser, serverError, unauthorized } from '../../../../../lib/chat/http';
import { voiceTranscriptState } from '../../../../../lib/chat/voice-transcription-queue';

const NOT_FOUND = () => jsonNoStore({ error: 'Mensaje no encontrado.' }, { status: 404 });

/**
 * GET /api/chat/voice-transcriptions/<messageId> → { status, transcript, stale }
 *
 * Asked by the voice note bubble while it shows «Transcribiendo…» (self-hosted Whisper, 2026-12-04).
 * The message's conversation goes through the same gate as the thread (guardConversation: session,
 * ownership or membership, current permission). Not found and not allowed answer the same 404.
 */
export async function GET(_request: Request, { params }: { params: Promise<{ messageId: string }> }) {
  try {
    if (!(await resolveSessionUser())) return unauthorized();
    const { messageId } = await params;
    if (!/^\d{1,10}$/.test(messageId) || Number(messageId) > 2_147_483_647) return NOT_FOUND();
    const idMessage = Number(messageId);
    const message = await prisma.chatMessage.findUnique({ where: { id: idMessage }, select: { id_conversation: true } });
    if (!message) return NOT_FOUND();
    const guard = await guardConversation(String(message.id_conversation));
    if ('response' in guard) return NOT_FOUND();
    return jsonNoStore(await voiceTranscriptState(idMessage));
  } catch (error) {
    return serverError('GET /api/chat/voice-transcriptions/[messageId]', error);
  }
}
