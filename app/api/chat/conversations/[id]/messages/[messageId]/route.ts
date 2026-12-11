import { NextRequest } from 'next/server';
import { prisma } from '../../../../../../../lib/prisma';
import { messageInclude, serializeMessage } from '../../../../../../../lib/chat/conversations';
import { conExtras } from '../../../../../../../lib/chat/message-extras';
import { readClientOrigin } from '../../../../../../../lib/chat/client-origin';
import { MAX_USER_MESSAGE_CHARS, normalizeMessageBody } from '../../../../../../../lib/chat/constants';
import {
  MessageEditError,
  MessageEditUnavailable,
  applyMessageChange,
  type MessageChangeActor,
} from '../../../../../../../lib/chat/message-edit';
import type { MessageChangeAction } from '../../../../../../../lib/chat/message-edit-rules';
import {
  badRequest,
  forbidden,
  guardConversation,
  jsonNoStore,
  readJsonBody,
  rejectOversizedBody,
  serverError,
} from '../../../../../../../lib/chat/http';

/**
 * EDIT or DELETE one of MY messages (2026-12-03, requested by Nicolás Rivera, conv 1 msg 45430).
 *
 *   PATCH  /api/chat/conversations/12/messages/345   { "body": "new text" }  -> { message, notice }
 *   DELETE /api/chat/conversations/12/messages/345                           -> { message, notice }
 *
 * PERMISSIONS: the thread's own gate (guardConversation: session + membership + current permission,
 * 404 otherwise); in a PROJECT the person must also be able to write. On top of that, only the
 * AUTHOR of a person's message can change it (lib/chat/message-edit-rules.ts): agents' messages and
 * system notices are never editable. The author comes from the session, never from the body.
 *
 * Edit = text only. Delete = soft delete (the row and the OneDrive files stay for audit; the content
 * is hidden for everyone). What the agents see: lib/chat/message-edit.ts.
 *
 * Rate limit: none, like POST /messages and the reactions route (the chat routes rely on the session
 * and the thread gate); a change is one indexed read + one short transaction.
 */
type Params = { params: Promise<{ id: string; messageId: string }> };

async function handle(request: NextRequest, { params }: Params, action: MessageChangeAction) {
  const { id, messageId } = await params;
  const guard = await guardConversation(id);
  if ('response' in guard) return guard.response;

  if (guard.kind === 'project' && !guard.projectWritable.ok) {
    return forbidden(guard.projectWritable.motivo);
  }

  const idMessage = Number.parseInt(messageId, 10);
  if (!Number.isInteger(idMessage) || idMessage <= 0 || String(idMessage) !== messageId) {
    return badRequest('Mensaje inválido.');
  }

  let newText: string | undefined;
  if (action === 'edit') {
    const oversized = rejectOversizedBody(request);
    if (oversized) return oversized;
    const body = await readJsonBody(request);
    if (!body) return badRequest('El cuerpo debe ser un objeto JSON.');
    const normalized = normalizeMessageBody(body.body, MAX_USER_MESSAGE_CHARS);
    if (!normalized.ok) return badRequest(normalized.error);
    newText = normalized.body;
  }

  const actor: MessageChangeActor = {
    userId: guard.user.id,
    conversationId: guard.conversationId,
    conversationKind: guard.kind,
  };
  const { clientIp, userAgent } = readClientOrigin(request);

  try {
    const { idNotice } = await applyMessageChange({ actor, idMessage, action, newText, clientIp, userAgent });
    const rows = await prisma.chatMessage.findMany({
      where: { id_conversation: guard.conversationId, id: { in: idNotice ? [idMessage, idNotice] : [idMessage] } },
      orderBy: { id: 'asc' },
      include: messageInclude,
    });
    const payload = await conExtras(rows.map(serializeMessage), guard.user.id);
    return jsonNoStore({
      message: payload.find((m) => m.id === idMessage) ?? null,
      notice: idNotice ? (payload.find((m) => m.id === idNotice) ?? null) : null,
    });
  } catch (error) {
    if (error instanceof MessageEditError) return jsonNoStore({ error: error.message }, { status: error.status });
    if (error instanceof MessageEditUnavailable) return jsonNoStore({ error: error.message }, { status: 503 });
    throw error;
  }
}

export async function PATCH(request: NextRequest, context: Params) {
  try {
    return await handle(request, context, 'edit');
  } catch (error) {
    return serverError('PATCH /api/chat/conversations/[id]/messages/[messageId]', error);
  }
}

export async function DELETE(request: NextRequest, context: Params) {
  try {
    return await handle(request, context, 'delete');
  } catch (error) {
    return serverError('DELETE /api/chat/conversations/[id]/messages/[messageId]', error);
  }
}
