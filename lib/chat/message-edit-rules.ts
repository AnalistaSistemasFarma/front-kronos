/**
 * EDIT and DELETE of a person's own chat message (2026-12-03) — the PURE rules, with no database,
 * so they can be unit-tested and shared by the API and the interface.
 *
 * Rules agreed with Nicolás Rivera (SynerLink conv 1, msg 45430):
 *  - Only the AUTHOR (the session user) edits or deletes, and only messages written by a PERSON.
 *    Agents' messages and system notices are never editable, not even by an administrator.
 *  - Edit = text only (attachments, GIFs, stickers and voice notes keep their content).
 *  - Delete = soft delete: the row stays, the content is hidden for everybody («Mensaje eliminado»),
 *    the attachments stop being served (the OneDrive files are kept for audit).
 *  - Time windows are configurable and OFF by default (no limit) until Nicolás decides:
 *    CHAT_MESSAGE_EDIT_WINDOW_MINUTES and CHAT_MESSAGE_DELETE_WINDOW_MINUTES (0 or empty = no limit).
 */

export type MessageChangeAction = 'edit' | 'delete';

/** Marker the interface paints instead of the content of a deleted message. */
export const DELETED_MESSAGE_LABEL = 'Mensaje eliminado';

/** Notice an agent receives when a message it ALREADY received is edited. */
export function editNoticeText(newText: string): string {
  return `[Aviso automático] El usuario editó su mensaje: ${newText}`;
}

/** Notice an agent receives when a message it ALREADY received is deleted. */
export const DELETE_NOTICE_TEXT = '[Aviso automático] El usuario eliminó un mensaje anterior.';

/**
 * Reads a window in minutes from an environment value. 0, empty, missing or invalid = no limit
 * (null). Kept as a function of the raw value so tests do not depend on process.env.
 */
export function parseWindowMinutes(raw: string | undefined | null): number | null {
  if (raw === undefined || raw === null || raw.trim() === '') return null;
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) return null;
  return n;
}

export interface MessageChangeWindows {
  editMinutes: number | null;
  deleteMinutes: number | null;
}

/** Windows configured for this server (see the env variables above). */
export function messageChangeWindows(env: Record<string, string | undefined> = process.env): MessageChangeWindows {
  return {
    editMinutes: parseWindowMinutes(env.CHAT_MESSAGE_EDIT_WINDOW_MINUTES),
    deleteMinutes: parseWindowMinutes(env.CHAT_MESSAGE_DELETE_WINDOW_MINUTES),
  };
}

/** What the rules need to know about the message. */
export interface ChangeableMessage {
  role: string;
  id_user_author: string | null;
  event_type: string | null;
  created_at: Date;
  /** The message has a GIF/sticker row (chat_message_media). */
  hasMedia: boolean;
  /** The message is a voice note (its body is written by the server). */
  isVoiceNote: boolean;
  /** Already deleted (a 'delete' row exists in chat_message_edit). */
  deleted: boolean;
  /** It is itself a notice posted for an agent after an edit/delete. */
  isNotice: boolean;
}

export interface ChangeContext {
  /** Session user id. */
  userId: string;
  /** Kind of conversation ('direct' | 'group' | 'people' | 'project'). */
  conversationKind: string;
  /** Owner of a DIRECT thread (conversation.id_user): old direct rows may lack id_user_author. */
  conversationOwnerId: string | null;
  now: Date;
  windows: MessageChangeWindows;
}

export type ChangeVerdict = { ok: true } | { ok: false; status: number; error: string };

/** Is the session user the author of this person's message? */
export function isOwnMessage(m: Pick<ChangeableMessage, 'role' | 'id_user_author'>, ctx: Pick<ChangeContext, 'userId' | 'conversationKind' | 'conversationOwnerId'>): boolean {
  if (m.role !== 'user') return false;
  if (m.id_user_author) return m.id_user_author === ctx.userId;
  // Old direct-thread rows have no author column: the only person there is the owner.
  return ctx.conversationKind === 'direct' && ctx.conversationOwnerId !== null && ctx.conversationOwnerId === ctx.userId;
}

function withinWindow(createdAt: Date, now: Date, minutes: number | null): boolean {
  if (minutes === null) return true;
  return now.getTime() - createdAt.getTime() <= minutes * 60_000;
}

/** Can the session user apply `action` to this message? Returns the HTTP answer when not. */
export function checkMessageChange(action: MessageChangeAction, m: ChangeableMessage, ctx: ChangeContext): ChangeVerdict {
  if (m.role !== 'user' || m.event_type !== null || m.isNotice) {
    return { ok: false, status: 403, error: 'Solo puede modificar mensajes escritos por una persona.' };
  }
  if (!isOwnMessage(m, ctx)) {
    return { ok: false, status: 403, error: 'Solo puede modificar sus propios mensajes.' };
  }
  if (m.deleted) {
    return { ok: false, status: 409, error: 'Este mensaje ya fue eliminado.' };
  }
  if (action === 'edit') {
    if (m.hasMedia || m.isVoiceNote) {
      return { ok: false, status: 400, error: 'Solo se puede editar el texto de un mensaje escrito.' };
    }
    if (!withinWindow(m.created_at, ctx.now, ctx.windows.editMinutes)) {
      return { ok: false, status: 403, error: `Solo puede editar un mensaje durante los primeros ${ctx.windows.editMinutes} minutos.` };
    }
  } else if (!withinWindow(m.created_at, ctx.now, ctx.windows.deleteMinutes)) {
    return { ok: false, status: 403, error: `Solo puede eliminar un mensaje durante los primeros ${ctx.windows.deleteMinutes} minutos.` };
  }
  return { ok: true };
}

/**
 * Who must be told about a change, from the delivery state of the ORIGINAL message.
 *
 *  - `mainDelivered`: chat_message.delivered_at was set (direct and project threads: the thread's
 *    agent already picked it up). In a group this column is not used.
 *  - `deliveries`: chat_message_delivery rows (groups and project mentions), one per agent.
 *
 * Before delivery nothing is posted: an edit is delivered with its new text (the body was
 * overwritten) and a delete marks the pending deliveries as done so the message never goes out.
 */
export function noticeTargets(params: {
  conversationKind: string;
  mainDelivered: boolean;
  deliveries: { id_agent: number; delivered: boolean }[];
}): { main: boolean; agents: number[] } {
  const { conversationKind, mainDelivered, deliveries } = params;
  const main = (conversationKind === 'direct' || conversationKind === 'project') && mainDelivered;
  const agents = deliveries.filter((d) => d.delivered).map((d) => d.id_agent);
  return { main, agents: [...new Set(agents)] };
}

/** Line the interface paints for a notice posted for an agent (instead of its raw text). */
export function noticeLabel(body: string): string {
  return body.startsWith(DELETE_NOTICE_TEXT)
    ? 'Se le avisó al asistente que se eliminó un mensaje.'
    : 'Se le avisó al asistente que se editó un mensaje.';
}

/** What the interface needs from a message to offer «Editar» / «Eliminar». */
export interface MessageActionsInput {
  id: number;
  role: string;
  eventType?: string | null;
  pending?: boolean;
  failed?: boolean;
  deleted?: boolean;
  noticeFor?: number;
  hasMedia: boolean;
  isVoiceNote: boolean;
}

/**
 * Interface rule (the server checks again): only MY saved person's messages, never a notice, a
 * system event or a deleted one; edit only plain text messages. `mine` comes from the bubble
 * (author = me, or role 'user' in a direct thread).
 */
export function messageActions(m: MessageActionsInput, mine: boolean): { canEdit: boolean; canDelete: boolean } {
  const base =
    mine &&
    m.role === 'user' &&
    m.id > 0 &&
    !m.pending &&
    !m.failed &&
    !m.deleted &&
    m.noticeFor === undefined &&
    !m.eventType;
  return { canEdit: base && !m.hasMedia && !m.isVoiceNote, canDelete: base };
}
