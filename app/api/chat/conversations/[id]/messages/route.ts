import { NextRequest } from 'next/server';
import { prisma } from '../../../../../../lib/prisma';
import { messageInclude, serializeMessage } from '../../../../../../lib/chat/conversations';
import { publicarMensajeDePersona } from '../../../../../../lib/chat/publicar-mensaje';
import { conExtras, cursorReacciones } from '../../../../../../lib/chat/message-extras';
import { readClientOrigin } from '../../../../../../lib/chat/client-origin';
import { editCursor } from '../../../../../../lib/chat/message-edit';
import {
  MAX_USER_MESSAGE_CHARS,
  MESSAGES_PAGE_DEFAULT,
  MESSAGES_PAGE_MAX,
  normalizeMessageBody,
  parseNonNegativeInt,
  parsePositiveInt,
} from '../../../../../../lib/chat/constants';
import {
  badRequest,
  forbidden,
  guardConversation,
  guardConversationForReading,
  jsonNoStore,
  readMessageRequest,
  rejectOversizedBody,
  serverError,
} from '../../../../../../lib/chat/http';
import {
  collectChatAttachments,
  type ChatAttachmentCandidate,
} from '../../../../../../lib/chat/attachments';
import {
  uploadChatAttachments,
  type UploadedChatAttachment,
} from '../../../../../../lib/chat/attachmentStorage';
import { prepareVoiceNote } from '../../../../../../lib/chat/voice-note-server';
import { transcribeVoiceNote, type VoiceTranscriptionResult } from '../../../../../../lib/chat/voice-transcription';
import { buildVoiceNoteBody, type AudioContainer } from '../../../../../../lib/chat/voice-note';
import { voiceJobCreate } from '../../../../../../lib/chat/voice-transcription-queue';

/**
 * Histórico de mensajes de una conversación, MÁS RECIENTES PRIMERO y paginado
 * por cursor.
 *
 *   GET /api/chat/conversations/12/messages?limit=30&before=<idMensaje>
 *
 * `before` es el id del mensaje más antiguo que ya tiene el cliente; la
 * siguiente página trae los inmediatamente anteriores. Se pagina por id y no
 * por offset porque el id es monótono y aprovecha el índice
 * (id_conversation, id DESC): una página profunda cuesta lo mismo que la
 * primera, y no se salta ni repite mensajes si llegan nuevos mientras tanto.
 *
 * Seguridad: guardConversation() valida sesión + propiedad del hilo + permiso
 * vigente sobre el agente. Un id de otra persona responde 404.
 */
export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const guard = await guardConversationForReading(id);
    if ('response' in guard) return guard.response;

    const sp = request.nextUrl.searchParams;
    const limit = parsePositiveInt(sp.get('limit'), MESSAGES_PAGE_DEFAULT, MESSAGES_PAGE_MAX);

    const rawBefore = sp.get('before');
    const before = parseNonNegativeInt(rawBefore);
    if (rawBefore !== null && rawBefore.trim() !== '' && before === null) {
      return badRequest('El cursor "before" debe ser un entero positivo.');
    }

    const rows = await prisma.chatMessage.findMany({
      where: {
        id_conversation: guard.conversationId,
        ...(before ? { id: { lt: before } } : {}),
      },
      orderBy: { id: 'desc' },
      // Se pide uno de más para saber si hay página siguiente sin un COUNT.
      take: limit + 1,
      include: messageInclude,
    });

    const hasMore = rows.length > limit;
    const page = hasMore ? rows.slice(0, limit) : rows;

    // Reacciones y GIF/stickers (2026-10-20), aparte y tolerantes a que las
    // tablas aún no existan. El cursor de reacciones solo va en la PRIMERA
    // página: es desde donde el sondeo pregunta «¿qué cambió?».
    // Edit cursor (2026-12-03): same idea, for edited/deleted messages; null if the table is missing.
    const [messages, reactionCursor, messageEditCursor] = await Promise.all([
      conExtras(page.map(serializeMessage), guard.user.id),
      before ? Promise.resolve(undefined) : cursorReacciones(guard.conversationId),
      before ? Promise.resolve(undefined) : editCursor(guard.conversationId).catch(() => null),
    ]);

    return jsonNoStore({
      messages,
      hasMore,
      nextCursor: hasMore ? page[page.length - 1].id : null,
      ...(reactionCursor !== undefined && reactionCursor !== null ? { reactionCursor } : {}),
      ...(messageEditCursor !== undefined && messageEditCursor !== null ? { editCursor: messageEditCursor } : {}),
    });
  } catch (error) {
    return serverError('GET /api/chat/conversations/[id]/messages', error);
  }
}

/**
 * Envía un mensaje del USUARIO, con o sin adjuntos.
 *
 *   POST /api/chat/conversations/12/messages
 *   Content-Type: application/json
 *   { "body": "…markdown…" }
 *
 *   POST /api/chat/conversations/12/messages
 *   Content-Type: multipart/form-data
 *   body=…markdown…  files=<archivo>  files=<archivo>  …
 *
 * Las dos codificaciones usan LOS MISMOS nombres de campo (`body`), así que el
 * camino de solo texto que ya existía no cambia en nada.
 *
 * El `body` se guarda como MARKDOWN CRUDO, jamás HTML: guardar HTML sería un
 * XSS almacenado esperando a que alguien lo renderice. Sanear y renderizar es
 * responsabilidad del cliente.
 *
 * El `role` lo pone el servidor ('user'): aunque el cliente mande otro, se
 * ignora. Un usuario no puede fabricar un mensaje que parezca del agente. Lo
 * mismo con el AUTOR: sale de la sesión, así que nadie puede escribir en
 * nombre de otra persona del grupo.
 *
 * -------------------------------------------------------------------------
 * EN UN GRUPO: LAS MENCIONES SON LO QUE DESPIERTA A LOS AGENTES
 * -------------------------------------------------------------------------
 * Un mensaje de grupo se le entrega SOLO a los agentes mencionados con `@`
 * (decisión de Nicolás, 2026-09-08). Sin mención no se le entrega a ninguno:
 * la gente puede hablar entre ella sin gastar una sesión de Claude por cada
 * frase. Las filas de entrega se crean en la MISMA transacción del mensaje: si
 * se crearan después, un fallo intermedio dejaría un mensaje que menciona a
 * alguien que nunca se va a enterar.
 *
 * -------------------------------------------------------------------------
 * ADJUNTOS
 * -------------------------------------------------------------------------
 * Con adjuntos el `body` SÍ puede ir vacío (mandar solo un archivo es un uso
 * legítimo); lo que se sigue rechazando es un mensaje del todo vacío —ni texto
 * ni archivos—, que solo ensuciaría el hilo.
 *
 * El archivo se sube a OneDrive ANTES de abrir la transacción y el mensaje con
 * sus filas de `chat_attachment` se crean JUNTOS, en una sola escritura
 * anidada. Nunca se crea el mensaje primero para "engancharle" los adjuntos
 * después: `chat_attachment.id_message` es NOT NULL y ese orden dejaría
 * mensajes a medias en cuanto una subida fallara.
 */
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const guard = await guardConversation(id);
    if ('response' in guard) return guard.response;

    // PROYECTO: leer basta con ser miembro; escribir exige rol (dueño o
    // editor), el agente vigente y tenerlo asignado (lib/chat/projects.ts).
    if (guard.kind === 'project' && !guard.projectWritable.ok) {
      return forbidden(guard.projectWritable.motivo);
    }

    const oversized = rejectOversizedBody(request);
    if (oversized) return oversized;

    const payload = await readMessageRequest(request);
    if (!payload) {
      return badRequest('El cuerpo debe ser un objeto JSON o un formulario multipart/form-data.');
    }

    let files: ChatAttachmentCandidate[] = [];
    if (payload.form) {
      const collected = collectChatAttachments(payload.form);
      if (!collected.ok) return badRequest(collected.error);
      files = collected.files;
    }

    // VOICE NOTE (2026-11-26): one checked audio file; the body is written by
    // the server (lib/chat/voice-note.ts), any text from the client is ignored.
    const now = new Date();
    let voice: { container: AudioContainer; durationMs: number } | null = null;
    if (payload.form && payload.fields.voiceNote === '1') {
      const checked = await prepareVoiceNote(files, payload.fields.voiceDurationMs, now);
      if (!checked.ok) return badRequest(checked.error);
      files = [checked.file];
      voice = { container: checked.container, durationMs: checked.durationMs };
    }

    // Con adjuntos, el texto es opcional. Sin adjuntos, se exige como siempre.
    const rawBody = voice ? '' : typeof payload.fields.body === 'string' ? payload.fields.body : '';
    let body = '';
    if (files.length === 0 || rawBody.trim() !== '') {
      const normalized = normalizeMessageBody(payload.fields.body, MAX_USER_MESSAGE_CHARS);
      if (!normalized.ok) return badRequest(normalized.error);
      body = normalized.body;
    }

    /*
     * EL MENSAJE CITADO SE VALIDA CONTRA ESTA CONVERSACIÓN.
     *
     * No basta con que el id exista: si se aceptara cualquiera, alguien podría
     * citar un mensaje de OTRA conversación y la cita —que viaja con el
     * extracto ya resuelto— le mostraría contenido que no le corresponde. Es
     * un id que llega del cliente, así que se comprueba dueño y todo.
     */
    let idReplyTo: number | null = null;
    const rawReply = payload.fields.replyTo;
    if (rawReply !== undefined && rawReply !== null && rawReply !== '') {
      const candidato = Number(rawReply);
      if (!Number.isInteger(candidato) || candidato <= 0) {
        return badRequest('El mensaje citado no es válido.');
      }
      const citado = await prisma.chatMessage.findUnique({
        where: { id: candidato },
        select: { id_conversation: true },
      });
      if (!citado || citado.id_conversation !== guard.conversationId) {
        return badRequest('Solo se puede citar un mensaje de esta misma conversación.');
      }
      idReplyTo = candidato;
    }

    // Origen de la conexión, para la auditoría. Sale de las cabeceras de la
    // petición, nunca del cuerpo; queda NULL si el proxy no las manda.
    const { clientIp, userAgent, clientDevice } = readClientOrigin(request);

    // OneDrive primero (operación externa, no transaccional). Si falla, se
    // responde sin haber escrito nada: no hay mensaje ni adjunto a medias.
    let uploaded: UploadedChatAttachment[] = [];
    // The transcription runs alongside the upload and never fails the message.
    const transcription: Promise<VoiceTranscriptionResult | null> = voice
      ? transcribeVoiceNote(files[0].blob, voice.container)
      : Promise.resolve(null);
    if (files.length > 0) {
      try {
        uploaded = await uploadChatAttachments(guard.conversationId, files, now);
      } catch (error) {
        console.error('[chat] no se pudieron subir los adjuntos del usuario a OneDrive:', error);
        return jsonNoStore(
          { error: 'No se pudieron guardar los adjuntos. El mensaje no se envió.' },
          { status: 502 }
        );
      }
    }

    // Self-hosted Whisper (CHAT_VOICE_STT_PROVIDER=whisper-local, 2026-12-04): the note is saved now
    // with a «transcribing» body and a job for the worker; the agents get it when the text is in
    // (lib/chat/voice-transcription-queue.ts).
    const voiceJob = voice ? voiceJobCreate(voice.durationMs, now) : null;
    if (voice) {
      const result = await transcription;
      if (result && result.status === 'failed') {
        console.warn(`[chat] voice note transcription failed (${result.reason}); saved without transcript.`);
      }
      body = voiceJob
        ? buildVoiceNoteBody(voice.durationMs, null, { pending: true })
        : buildVoiceNoteBody(voice.durationMs, result?.status === 'ok' ? result.text : null);
    }

    // Mensaje + adjuntos + entregas + bandeja en una transacción, y el push
    // entre personas: lib/chat/publicar-mensaje.ts (lo comparte «Reenviar»).
    const { message, notifiedAgents } = await publicarMensajeDePersona(guard, {
      body,
      uploaded,
      idReplyTo,
      clientIp,
      userAgent,
      clientDevice,
      now,
      voiceJob,
    });

    return jsonNoStore(
      {
        message: serializeMessage(message),
        // Para que la interfaz pueda decir "no mencionó a ningún asistente"
        // en vez de dejar al usuario esperando una respuesta que no viene.
        // En un PROYECTO no hay menciones: todo mensaje va al agente del
        // proyecto, que lo recoge por el PUENTE de hilos (llave 'projects');
        // la sesión viva del bot no lo ve (su bandeja solo lee 'direct').
        notifiedAgents,
      },
      { status: 201 }
    );
  } catch (error) {
    return serverError('POST /api/chat/conversations/[id]/messages', error);
  }
}
