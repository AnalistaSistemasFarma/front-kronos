import { NextRequest, NextResponse } from 'next/server';
import { NO_STORE } from '../../../../../../../lib/chat/http';
import { checkWorkerAuth } from '../../../../../../../lib/meeting-recorder/worker-auth';
import { voiceJobAudioItem } from '../../../../../../../lib/chat/voice-transcription-queue';
import { downloadChatAttachment } from '../../../../../../../lib/chat/attachmentStorage';
import { parseVoiceJobId, voiceJobErrorResponse } from '../../../../../../../lib/chat/voice-transcription-http';

/** GET /api/chat/voice-transcriptions/worker/<idMessage>/audio → the audio of a job this worker holds. */
export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = checkWorkerAuth(request.headers);
  if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status, headers: NO_STORE });
  try {
    const id = parseVoiceJobId((await params).id);
    const item = await voiceJobAudioItem(id, auth.workerId);
    const content = await downloadChatAttachment(item);
    if (!content?.stream) return NextResponse.json({ error: 'No se pudo recuperar el audio.' }, { status: 502, headers: NO_STORE });
    return new NextResponse(content.stream, {
      status: 200,
      headers: {
        ...NO_STORE,
        'Content-Type': 'application/octet-stream',
        ...(content.contentLength ? { 'Content-Length': content.contentLength } : {}),
      },
    });
  } catch (error) {
    return voiceJobErrorResponse('worker audio', error);
  }
}
