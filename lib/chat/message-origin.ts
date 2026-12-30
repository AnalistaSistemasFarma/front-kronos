import 'server-only';
import { prisma } from '../prisma';
import { editTableMissing } from './message-edit';

/**
 * Who produced a message with role "user". The app also inserts messages in the name of a person: task dispatch, project proposal,
 * shared mail, project grant, meeting summary and late voice transcript. They carry content that the person did not write, so they
 * authorize nothing. An edit notice is the own text of the person.
 */
export type MessageOrigin = 'person' | 'app' | 'delete_notice';

export interface OriginMessage {
  id: number;
  id_user_author: string | null;
  created_at: Date;
  user_agent: string | null;
}

/** Rows written together with their message have the same date. The columns round it in different ways. */
const SAME_INSTANT_MS = 10;
const sameInstant = (a: Date, b: Date) => Math.abs(a.getTime() - b.getTime()) <= SAME_INSTANT_MS;

/** A table that this database does not have yet cannot hold a row about the message. */
async function rowsOrMissing<T>(query: Promise<T[]>): Promise<T[]> {
  try {
    return await query;
  } catch (error) {
    if ((error as { code?: string } | null)?.code === 'P2021' || editTableMissing(error)) return [];
    throw error;
  }
}

export async function originsOf(messages: OriginMessage[], idConversation: number): Promise<Map<number, MessageOrigin>> {
  const origins = new Map<number, MessageOrigin>();
  const pending: OriginMessage[] = [];
  for (const message of messages) {
    // A message from the browser always has its user agent. A background job has none.
    if (!message.user_agent || /meeting recorder$/i.test(message.user_agent)) origins.set(message.id, 'app');
    else pending.push(message);
  }
  if (pending.length === 0) return origins;

  const times = pending.map((m) => m.created_at.getTime());
  const created_at = { gte: new Date(Math.min(...times) - SAME_INSTANT_MS), lte: new Date(Math.max(...times) + SAME_INSTANT_MS) };
  const where = { id_chat_conversation: idConversation, created_at };
  const select = { id_user: true, created_at: true } as const;
  const [shares, grants, notices] = await Promise.all([
    rowsOrMissing(prisma.emailAgentShare.findMany({ where, select })),
    rowsOrMissing(prisma.chatProjectGrant.findMany({ where, select })),
    rowsOrMissing(prisma.chatMessageEdit.findMany({ where: { id_notice_message: { in: pending.map((m) => m.id) }, action: 'delete' }, select: { id_notice_message: true } })),
  ]);
  const deleteNotices = new Set(notices.map((n) => n.id_notice_message));
  for (const message of pending) {
    const inserted = [...shares, ...grants].some((row) => row.id_user === message.id_user_author && sameInstant(row.created_at, message.created_at));
    origins.set(message.id, inserted ? 'app' : deleteNotices.has(message.id) ? 'delete_notice' : 'person');
  }
  return origins;
}
