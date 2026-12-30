import 'server-only';
import { prisma } from '../prisma';
import { parseVoiceNoteBody } from './voice-note';
import {
  DELETE_NOTICE_TEXT,
  checkMessageChange,
  editNoticeText,
  messageChangeWindows,
  noticeTargets,
  type MessageChangeAction,
} from './message-edit-rules';

/**
 * EDIT and DELETE of a person's own chat message (2026-12-03) — the part that touches the database.
 * Rules: lib/chat/message-edit-rules.ts. Model: ChatMessageEdit in prisma/schema.prisma.
 *
 * HOW THE AGENTS SEE IT (no change in the bridges or the channel servers: they all read
 * GET /api/chat/agent/inbox, which only returns undelivered rows):
 *  - Edited BEFORE delivery: chat_message.body is overwritten, so the agent receives the new text.
 *  - Deleted BEFORE delivery: the pending deliveries are marked as done (chat_message.delivered_at in
 *    direct/project threads, chat_message_delivery rows in groups and project mentions), so the
 *    message never goes out; its body is '' anyway.
 *  - Edited/deleted AFTER delivery: a short NOTICE message (role 'user', same author) is posted for
 *    exactly the agents that had received the original; it goes through the normal inbox.
 *
 * Every read here tolerates the table not existing yet (code shipped before the DDL): the chat keeps
 * working and edit/delete answer 503.
 */

export class MessageEditUnavailable extends Error {
  constructor() {
    super('La edición y eliminación de mensajes aún no está habilitada en esta base de datos.');
    this.name = 'MessageEditUnavailable';
  }
}

export class MessageEditError extends Error {
  constructor(
    message: string,
    public readonly status: number
  ) {
    super(message);
    this.name = 'MessageEditError';
  }
}

/** Is chat_message_edit missing in this database? (Prisma P2021 or SQL Server 208). */
export function editTableMissing(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) return false;
  const e = error as { code?: string; number?: number; message?: string };
  return e.code === 'P2021' || e.number === 208 || /Invalid object name 'dbo\.chat_message_edit'/i.test(e.message ?? '');
}

/** What the interface needs to know about the edits of a page of messages. */
export interface MessageEditInfo {
  /** Messages edited at least once (and not deleted): last edit time. */
  editedAt: Map<number, string>;
  /** Messages deleted. */
  deleted: Set<number>;
  /** Notice messages posted for an agent → the message they talk about. */
  noticeFor: Map<number, number>;
}

export function emptyEditInfo(): MessageEditInfo {
  return { editedAt: new Map(), deleted: new Set(), noticeFor: new Map() };
}

/** Edit markers of these messages. One indexed query; never throws because of a missing table. */
export async function editInfoFor(ids: number[]): Promise<MessageEditInfo> {
  const info = emptyEditInfo();
  if (ids.length === 0) return info;
  try {
    const rows = await prisma.chatMessageEdit.findMany({
      where: { OR: [{ id_message: { in: ids } }, { id_notice_message: { in: ids } }] },
      select: { id: true, id_message: true, action: true, edited_at: true, id_notice_message: true },
      orderBy: { id: 'asc' },
    });
    for (const r of rows) {
      if (ids.includes(r.id_message)) {
        if (r.action === 'delete') info.deleted.add(r.id_message);
        else info.editedAt.set(r.id_message, r.edited_at.toISOString());
      }
      if (r.id_notice_message !== null && ids.includes(r.id_notice_message)) {
        info.noticeFor.set(r.id_notice_message, r.id_message);
      }
    }
    for (const id of info.deleted) info.editedAt.delete(id);
  } catch (error) {
    if (!editTableMissing(error)) throw error;
  }
  return info;
}

/**
 * Ids (of these) whose message was deleted. Used by the attachment and forward routes.
 * Fails OPEN on purpose (logs and answers «none deleted»): hiding a deleted message's files is about
 * what people see, not an access control (the thread gate still applies), and a hiccup reading this
 * table must not break every download in the chat.
 */
export async function deletedMessageIds(ids: number[]): Promise<Set<number>> {
  if (ids.length === 0) return new Set();
  try {
    const rows = await prisma.chatMessageEdit.findMany({
      where: { id_message: { in: ids }, action: 'delete' },
      select: { id_message: true },
    });
    return new Set(rows.map((r) => r.id_message));
  } catch (error) {
    if (!editTableMissing(error)) console.error('[chat] deleted message lookup', error);
    return new Set();
  }
}

/**
 * Same question for a WRITE that a message authorises: here a failed read throws, so the caller refuses.
 * Without the table no message can have been deleted.
 */
export async function deletedMessageIdsStrict(ids: number[]): Promise<Set<number>> {
  if (ids.length === 0) return new Set();
  try {
    const rows = await prisma.chatMessageEdit.findMany({
      where: { id_message: { in: ids }, action: 'delete' },
      select: { id_message: true },
    });
    return new Set(rows.map((r) => r.id_message));
  } catch (error) {
    if (editTableMissing(error)) return new Set();
    throw error;
  }
}

/** Live-update cursor of a conversation: highest chat_message_edit id. null = table missing. */
export async function editCursor(idConversation: number): Promise<number | null> {
  try {
    const row = await prisma.chatMessageEdit.findFirst({
      where: { id_conversation: idConversation },
      orderBy: { id: 'desc' },
      select: { id: true },
    });
    return row?.id ?? 0;
  } catch (error) {
    if (editTableMissing(error)) return null;
    throw error;
  }
}

/** Cap of messages re-sent in ONE poll round. */
const MAX_CHANGED_MESSAGES = 100;

/**
 * Messages changed in this conversation since `after` (open-thread poll). `after = 0` is a client
 * without a cursor: only the current cursor is returned, without walking the history.
 */
export async function changedMessageIds(
  idConversation: number,
  after: number
): Promise<{ cursor: number; ids: number[] } | null> {
  const cursor = await editCursor(idConversation);
  if (cursor === null) return null;
  if (after <= 0 || cursor <= after) return { cursor: Math.max(cursor, after), ids: [] };
  const rows = await prisma.chatMessageEdit.findMany({
    where: { id_conversation: idConversation, id: { gt: after, lte: cursor } },
    select: { id_message: true },
    orderBy: { id: 'asc' },
    take: 1_000,
  });
  return { cursor, ids: [...new Set(rows.map((r) => r.id_message))].slice(-MAX_CHANGED_MESSAGES) };
}

/** The session user and the conversation, as already checked by guardConversation(). */
export interface MessageChangeActor {
  userId: string;
  conversationId: number;
  conversationKind: string;
}

/**
 * Applies an edit or a delete. Returns the id of the notice message posted for agents (or null).
 * Throws MessageEditError (with the HTTP status) or MessageEditUnavailable.
 */
export async function applyMessageChange(params: {
  actor: MessageChangeActor;
  idMessage: number;
  action: MessageChangeAction;
  /** Required for 'edit' (already normalized by the route). */
  newText?: string;
  clientIp: string | null;
  userAgent: string | null;
  now?: Date;
}): Promise<{ changed: boolean; idNotice: number | null }> {
  const { actor, idMessage, action, clientIp, userAgent } = params;
  const now = params.now ?? new Date();

  const message = await prisma.chatMessage.findUnique({
    where: { id: idMessage },
    select: {
      id: true,
      id_conversation: true,
      role: true,
      body: true,
      id_user_author: true,
      event_type: true,
      created_at: true,
      delivered_at: true,
      deliveries: { select: { id_agent: true, delivered_at: true } },
      media: { select: { id_message: true } },
      conversation: { select: { kind: true, id_user: true } },
    },
  });
  // Same 404 for «does not exist» and «belongs to another conversation».
  if (!message || message.id_conversation !== actor.conversationId) {
    throw new MessageEditError('Mensaje no encontrado.', 404);
  }

  let previous: { id_message: number; action: string; id_notice_message: number | null }[];
  try {
    previous = await prisma.chatMessageEdit.findMany({
      where: { OR: [{ id_message: idMessage, action: 'delete' }, { id_notice_message: idMessage }] },
      select: { id_message: true, action: true, id_notice_message: true },
    });
  } catch (error) {
    if (editTableMissing(error)) throw new MessageEditUnavailable();
    throw error;
  }

  const verdict = checkMessageChange(
    action,
    {
      role: message.role,
      id_user_author: message.id_user_author,
      event_type: message.event_type,
      created_at: message.created_at,
      hasMedia: message.media !== null,
      isVoiceNote: parseVoiceNoteBody(message.body) !== null,
      deleted: previous.some((p) => p.id_message === idMessage && p.action === 'delete'),
      isNotice: previous.some((p) => p.id_notice_message === idMessage),
    },
    {
      userId: actor.userId,
      conversationKind: message.conversation.kind,
      conversationOwnerId: message.conversation.id_user,
      now,
      windows: messageChangeWindows(),
    }
  );
  if (!verdict.ok) throw new MessageEditError(verdict.error, verdict.status);

  const newBody = action === 'edit' ? (params.newText ?? '') : '';
  if (action === 'edit' && newBody === message.body) return { changed: false, idNotice: null };

  const kind = message.conversation.kind;
  const targets = noticeTargets({
    conversationKind: kind,
    mainDelivered: message.delivered_at !== null,
    deliveries: message.deliveries.map((d) => ({ id_agent: d.id_agent, delivered: d.delivered_at !== null })),
  });
  const mainThread = kind === 'direct' || kind === 'project';

  try {
    return await prisma.$transaction(async (tx) => {
      // Optimistic concurrency: the body must still be what we read (two tabs, double click).
      const updated = await tx.chatMessage.updateMany({
        where: { id: idMessage, body: message.body },
        data: {
          body: newBody,
          // Deleted before the thread's agent picked it up: it must never be delivered.
          ...(action === 'delete' && mainThread && message.delivered_at === null ? { delivered_at: now } : {}),
        },
      });
      if (updated.count === 0) throw new MessageEditError('El mensaje cambió mientras lo modificaba. Intente de nuevo.', 409);

      if (action === 'delete') {
        // Pending mentions (groups, project mentions): never delivered either.
        await tx.chatMessageDelivery.updateMany({
          where: { id_message: idMessage, delivered_at: null },
          data: { delivered_at: now },
        });
      }

      let idNotice: number | null = null;
      if (targets.main || targets.agents.length > 0) {
        const notice = await tx.chatMessage.create({
          data: {
            id_conversation: actor.conversationId,
            role: 'user',
            body: action === 'edit' ? editNoticeText(newBody) : DELETE_NOTICE_TEXT,
            created_at: now,
            id_user_author: actor.userId,
            client_ip: clientIp,
            user_agent: userAgent,
            // Only the agents that had the original: in a direct/project thread the main agent picks
            // it up only when it had received the original.
            ...(mainThread && !targets.main ? { delivered_at: now } : {}),
            ...(action === 'edit' ? { id_reply_to: idMessage } : {}),
            ...(targets.agents.length > 0
              ? { deliveries: { create: targets.agents.map((idAgent) => ({ id_agent: idAgent })) } }
              : {}),
          },
          select: { id: true },
        });
        idNotice = notice.id;
      }

      await tx.chatMessageEdit.create({
        data: {
          id_message: idMessage,
          id_conversation: actor.conversationId,
          action,
          previous_text: message.body,
          new_text: action === 'edit' ? newBody : null,
          edited_by: actor.userId,
          edited_at: now,
          id_notice_message: idNotice,
          client_ip: clientIp,
          user_agent: userAgent,
        },
      });

      return { changed: true, idNotice };
    });
  } catch (error) {
    if (editTableMissing(error)) throw new MessageEditUnavailable();
    throw error;
  }
}
