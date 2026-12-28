import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '../../../../../lib/prisma';
import { deletedMessageIds } from '../../../../../lib/chat/message-edit';
import { assertConversationOwnership, assertRetiredConversationRead } from '../../../../../lib/chat/access';
import { authenticateAgent } from '../../../../../lib/chat/agent-auth';
import { agentePuedeBajarAdjuntoDeMesa } from '../../../../../lib/proyectos/mesas';
import {
  buildContentDisposition,
  canAccessChatAttachment,
  inlineImageContentType,
  safeDownloadContentType,
  type ChatAttachmentRequester,
} from '../../../../../lib/chat/attachments';
import { downloadChatAttachment } from '../../../../../lib/chat/attachmentStorage';
import {
  NO_STORE,
  guardConversation,
  resolveSessionUser,
  serverError,
  unauthorized,
} from '../../../../../lib/chat/http';

// El archivo se transmite en vivo desde Graph: nada de esto se cachea ni se
// prerenderiza.
export const dynamic = 'force-dynamic';

/**
 * DESCARGA DE UN ADJUNTO.
 *
 *   GET /api/chat/attachments/42
 *   (sesión de NextAuth)  ó  Authorization: Bearer <llave del agente>
 *
 * -------------------------------------------------------------------------
 * ESTE ES EL PUNTO DELICADO DEL MÓDULO
 * -------------------------------------------------------------------------
 * El id del adjunto es un entero secuencial y visible: cambiarlo en la barra de
 * direcciones es el ataque obvio (IDOR). Por eso la ruta autoriza en dos
 * caminos, y ninguno acepta identidad del cliente:
 *
 *   - USUARIO: la identidad sale de la SESIÓN. Solo puede bajar adjuntos de
 *     conversaciones cuyo `id_user` sea el suyo, y además se revalida
 *     `assertConversationOwnership` (que también comprueba que TODAVÍA tenga
 *     permiso sobre ese agente): si le revocaron el módulo, los enlaces viejos
 *     dejan de servir.
 *   - AGENTE: la identidad sale de la LLAVE (lib/chat/agent-auth.ts), jamás de
 *     un parámetro. Solo los adjuntos de conversaciones de SU agente.
 *
 * Todo lo demás responde 404 —nunca 403—: un 403 le confirmaría a quien va
 * probando números que ese adjunto existe pero es de otra persona. Con 404 no
 * aprende nada.
 *
 * -------------------------------------------------------------------------
 * POR QUÉ SE TRANSMITE Y NO SE REDIRIGE
 * -------------------------------------------------------------------------
 * El contenido pasa POR LA APLICACIÓN, con el token de Graph del servidor. NO
 * se redirige al `web_url` guardado ni a la URL preautenticada que devuelve
 * Graph: esas URL funcionan sin sesión y se reenvían por correo o por chat con
 * un copiar y pegar, así que la autorización de arriba se volvería decorativa.
 * Con el paso a través, el permiso se comprueba en CADA descarga.
 *
 * -------------------------------------------------------------------------
 * GRUPOS Y PERSONAS (2026-10-01)
 * -------------------------------------------------------------------------
 * La regla de arriba es la del hilo DIRECTO (dueño + permiso sobre el agente).
 * Un grupo o un hilo entre personas no tiene "dueño": ahí la persona puede
 * bajar el adjunto si hoy puede abrir ese hilo, con la MISMA puerta que usa el
 * hilo (guardConversation → assertGroupAccess / assertPeopleAccess). Antes esos
 * adjuntos respondían 404 a todos.
 *
 * -------------------------------------------------------------------------
 * VISTA PREVIA (?inline=1)
 * -------------------------------------------------------------------------
 * Para la miniatura y el visor del chat. Misma autorización, sin atajos; solo
 * cambia la respuesta, y solo si el adjunto es una imagen de mapa de bits
 * (inlineImageContentType: nunca SVG): `Content-Disposition: inline`, el tipo
 * real, `nosniff`, una CSP que no deja ejecutar nada y caché PRIVADA de 10 min
 * para no volver a pedirle el archivo a Graph cada vez que se pinta el hilo.
 * Cualquier otro archivo con `?inline=1` se descarga igual que siempre.
 */
export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;

    const attachmentId = Number.parseInt(id, 10);
    if (!Number.isInteger(attachmentId) || attachmentId <= 0) return notFound();

    /* ─────────────────── 1. Quién pide (nunca el cliente) ──────────────── */

    let requester: ChatAttachmentRequester;
    let sessionEmail: string | null = null;
    // Alcance de la llave del agente (lib/chat/agent-keys.ts): la del puente
    // de hilos solo baja adjuntos de PROYECTOS; la del bot vivo, nunca de uno.
    let agentScope: 'channel' | 'projects' | null = null;

    if (request.headers.get('authorization')) {
      // Si trae Bearer, se resuelve como agente o no se resuelve: no se cae de
      // vuelta a la sesión, para que una llave revocada no pase de agachadas
      // con la cookie de quien tenga el navegador abierto.
      const agent = await authenticateAgent(request);
      if (!agent) return unauthorized();
      requester = { kind: 'agent', idAgent: agent.idAgent };
      agentScope = agent.scope;
    } else {
      const user = await resolveSessionUser();
      if (!user) return unauthorized();
      requester = { kind: 'user', userId: user.id };
      sessionEmail = user.email;
    }

    /* ──────────────────── 2. El adjunto y su dueño ─────────────────────── */

    const attachment = await prisma.chatAttachment.findUnique({
      where: { id: attachmentId },
      select: {
        file_name: true,
        content_type: true,
        onedrive_item_id: true,
        id_message: true,
        message: {
          select: {
            conversation: { select: { id: true, kind: true, id_user: true, id_agent: true } },
          },
        },
      },
    });
    if (!attachment) return notFound();
    // Deleted message (2026-12-03): its files are kept in OneDrive for audit but no longer served.
    if ((await deletedMessageIds([attachment.id_message])).size > 0) return notFound();

    const conversation = attachment.message.conversation;

    if (agentScope !== null && (agentScope === 'projects') !== (conversation.kind === 'project')) {
      return notFound();
    }

    if (requester.kind === 'user' && conversation.kind !== 'direct') {
      // Grupo o personas: la misma puerta del hilo (ver arriba).
      const guard = await guardConversation(String(conversation.id));
      if ('response' in guard) return notFound();
    } else {
      let allowed = canAccessChatAttachment(
        {
          conversationUserId: conversation.id_user,
          conversationAgentId: conversation.id_agent,
        },
        requester
      );
      // MESA DE DISCUSIÓN (2026-11-11): los agentes de la mesa se pasan
      // archivos. Con la llave del puente, un participante de ESA mesa (que no
      // es el moderador, dueño del hilo) puede bajar sus adjuntos; nadie más.
      if (!allowed && requester.kind === 'agent' && agentScope === 'projects' && conversation.kind === 'project') {
        allowed = await agentePuedeBajarAdjuntoDeMesa(requester.idAgent, conversation.id);
      }
      if (!allowed) return notFound();

      // Segunda vuelta para el usuario: propiedad del hilo + permiso VIGENTE
      // sobre el agente. Es el mismo guardia del resto del módulo
      // (lib/chat/http.ts, guardConversation).
      if (requester.kind === 'user') {
        const owned = (await assertConversationOwnership(sessionEmail ?? '', conversation.id))
          ?? (await assertRetiredConversationRead(sessionEmail ?? '', conversation.id));
        if (!owned) return notFound();
      }
    }

    /* ─────────────────────── 3. El contenido ───────────────────────────── */

    if (!attachment.onedrive_item_id) return notFound();

    const content = await downloadChatAttachment(attachment.onedrive_item_id);
    if (!content || !content.stream) {
      return NextResponse.json(
        { error: 'No se pudo recuperar el archivo.' },
        { status: 502, headers: NO_STORE }
      );
    }

    const imagenEnLinea =
      request.nextUrl.searchParams.get('inline') === '1'
        ? inlineImageContentType(attachment.content_type, attachment.file_name)
        : null;

    const headers = new Headers(imagenEnLinea ? undefined : NO_STORE);
    if (imagenEnLinea) {
      headers.set('Content-Type', imagenEnLinea);
      headers.set('Content-Disposition', buildContentDisposition(attachment.file_name, 'inline'));
      headers.set('Cache-Control', 'private, max-age=600');
      headers.set('Content-Security-Policy', "default-src 'none'; sandbox");
    } else {
      headers.set('Content-Type', safeDownloadContentType(attachment.content_type, attachment.file_name));
      headers.set('Content-Disposition', buildContentDisposition(attachment.file_name));
    }
    // El navegador NO debe adivinar el tipo: con `attachment` + `nosniff`, un
    // archivo subido por un tercero no se puede hacer pasar por HTML.
    headers.set('X-Content-Type-Options', 'nosniff');
    if (content.contentLength) headers.set('Content-Length', content.contentLength);

    return new NextResponse(content.stream, { status: 200, headers });
  } catch (error) {
    return serverError('GET /api/chat/attachments/[id]', error);
  }
}

/** 404 sin pistas: mismo cuerpo tanto si no existe como si es de otra persona. */
function notFound() {
  return NextResponse.json({ error: 'Adjunto no encontrado.' }, { status: 404, headers: NO_STORE });
}
