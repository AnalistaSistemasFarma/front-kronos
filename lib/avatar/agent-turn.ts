import 'server-only';
import { deletedMessageIdsStrict, editTableMissing } from '../chat/message-edit';
import { prisma } from '../prisma';

/**
 * The message an assistant is serving, and the person who wrote it. Used by the assistant's own profile
 * image (agent-request.ts), where that message is what authorises the change. Everything is read from the
 * database, and a failed read refuses the change.
 */

export type RejectionStatus = 400 | 403 | 404 | 409 | 429 | 502 | 503;

/** The text is written for the person, in Spanish. `reason` is the short code for the audit row. */
export class AgentImageRejection extends Error {
  constructor(message: string, readonly status: RejectionStatus, readonly reason: string) {
    super(message);
  }
}

/**
 * How old the message may be. The longest turn of an assistant is 60 minutes (TIMEOUT_TURNO_DEFECTO_MS and
 * its cap in puente-hilos/src/config.mjs), plus 15 for a message that waited for the previous turn.
 */
export const TURN_WINDOW_MS = 75 * 60 * 1000;

/** Rows written together with their message carry the same date; the columns round it differently. */
const SAME_INSTANT_MS = 10;

const TURN_MESSAGE = 'No se pudo comprobar quién escribió el mensaje.';
const REPEAT_MESSAGE = 'Después de ese mensaje llegó otro para este asistente. Pida a la persona que repita su solicitud y use ese mensaje nuevo.';
const EXPIRED_MESSAGE = 'Ese mensaje ya no es reciente. Pida a la persona que repita su solicitud.';
const NOT_WRITTEN_MESSAGE = 'Ese mensaje lo generó SynerLink, no lo escribió la persona. Pídale que haga la solicitud en el chat.';
const NOT_ADDRESSED_MESSAGE = 'Ese mensaje no iba dirigido a este asistente.';
const NOT_MEMBER_MESSAGE = 'La persona que escribió el mensaje ya no participa en esta conversación.';
const UNCHECKED_MESSAGE = 'No se pudo comprobar el mensaje en este momento. Intente de nuevo en un minuto.';

export interface TurnRequest {
  agentCode: string;
  idConversation: number;
  idMessage: number;
}

export interface Turn {
  idAgent: number;
  agentCode: string;
  idUser: string;
  email: string;
}

/** What is known so far, for the audit row of a refusal. */
export interface TurnTrace {
  idUser?: string;
  email?: string;
}

interface UserMessage {
  id: number;
  id_user_author: string | null;
  created_at: Date;
  delivered_at: Date | null;
  user_agent: string | null;
  deliveries: Array<{ id_agent: number }>;
}

const sameInstant = (a: Date, b: Date) => Math.abs(a.getTime() - b.getTime()) <= SAME_INSTANT_MS;

/**
 * Did this message go to the agent? In its own thread every message does, except in a project the ones that
 * mention only other agents: those are born delivered. Elsewhere it needs its own delivery row.
 */
function addressedTo(message: UserMessage, kind: string, ownThread: boolean): boolean {
  if (message.deliveries.length > 0) return true;
  if (!ownThread) return false;
  return kind !== 'project' || !message.delivered_at || !sameInstant(message.delivered_at, message.created_at);
}

type Origin = 'person' | 'app' | 'delete_notice';

/** A table that this database does not have yet cannot hold a row about the message. */
async function rowsOrMissing<T>(query: Promise<T[]>): Promise<T[]> {
  try {
    return await query;
  } catch (error) {
    if ((error as { code?: string } | null)?.code === 'P2021' || editTableMissing(error)) return [];
    throw error;
  }
}

/**
 * Who produced each message. The app also inserts messages in the name of a person (task dispatch, project
 * proposal, shared mail, project grant, meeting summary, late voice transcript). They carry content that the
 * person did not write, so they do not authorise anything. An edit notice is the person's own text.
 */
async function originsOf(messages: UserMessage[], idConversation: number): Promise<Map<number, Origin>> {
  const origins = new Map<number, Origin>();
  const pending: UserMessage[] = [];
  for (const message of messages) {
    // Messages from the browser always carry its user agent; background jobs have none.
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
    rowsOrMissing(
      prisma.chatMessageEdit.findMany({
        where: { id_notice_message: { in: pending.map((m) => m.id) }, action: 'delete' },
        select: { id_notice_message: true },
      })
    ),
  ]);
  const deleteNotices = new Set(notices.map((n) => n.id_notice_message));
  for (const message of pending) {
    const inserted = [...shares, ...grants].some((row) => row.id_user === message.id_user_author && sameInstant(row.created_at, message.created_at));
    origins.set(message.id, inserted ? 'app' : deleteNotices.has(message.id) ? 'delete_notice' : 'person');
  }
  return origins;
}

/** Reads the turn. `trace` receives the person as soon as it is known. */
export async function readTurn(request: TurnRequest, now: Date, trace: TurnTrace): Promise<Turn> {
  try {
    return await checkTurn(request, now, trace);
  } catch (error) {
    if (error instanceof AgentImageRejection) throw error;
    console.error('[avatar] the message could not be checked', error);
    throw new AgentImageRejection(UNCHECKED_MESSAGE, 503, 'unchecked');
  }
}

async function checkTurn(request: TurnRequest, now: Date, trace: TurnTrace): Promise<Turn> {
  const reject = (reason: string, message = TURN_MESSAGE) => new AgentImageRejection(message, 403, reason);
  const agent = await prisma.agent.findFirst({ where: { code: request.agentCode, is_active: true }, select: { id_agent: true, code: true } });
  if (!agent) throw reject('unknown_agent');

  const messageFields = {
    id: true,
    id_user_author: true,
    created_at: true,
    delivered_at: true,
    user_agent: true,
    deliveries: { where: { id_agent: agent.id_agent }, select: { id_agent: true } },
  } as const;
  const message = await prisma.chatMessage.findUnique({
    where: { id: request.idMessage },
    select: {
      ...messageFields,
      id_conversation: true,
      role: true,
      conversation: { select: { kind: true, id_agent: true, id_user: true, id_project: true, archived: true } },
    },
  });
  if (!message || message.id_conversation !== request.idConversation) throw reject('unknown_message');
  if (message.role !== 'user' || !message.id_user_author) throw reject('not_a_person');
  const idUser = message.id_user_author;
  trace.idUser = idUser;

  const { kind, archived, id_project: idProject } = message.conversation;
  if (archived || (kind !== 'direct' && kind !== 'group' && kind !== 'project')) throw reject('conversation');
  if (kind === 'direct' && (message.conversation.id_user !== idUser || message.conversation.id_agent !== agent.id_agent)) throw reject('conversation');
  if (now.getTime() - message.created_at.getTime() > TURN_WINDOW_MS) throw reject('expired', EXPIRED_MESSAGE);

  const ownThread = kind !== 'group' && message.conversation.id_agent === agent.id_agent;
  if (!addressedTo(message, kind, ownThread)) throw reject('not_addressed', NOT_ADDRESSED_MESSAGE);
  if (kind === 'project') {
    if (!idProject || (await prisma.chatProjectMember.count({ where: { id_project: idProject, id_user: idUser } })) === 0) throw reject('not_member', NOT_MEMBER_MESSAGE);
  } else if (kind === 'group') {
    if ((await prisma.chatParticipant.count({ where: { id_conversation: request.idConversation, id_user: idUser } })) === 0) throw reject('not_member', NOT_MEMBER_MESSAGE);
  }
  if ((await deletedMessageIdsStrict([request.idMessage])).has(request.idMessage)) throw reject('deleted');

  // The message being served is the last one for this agent. A quick second message of the same person is
  // part of the same request; a message of anyone else, or one that the app inserted, starts another turn.
  const later = (
    await prisma.chatMessage.findMany({
      where: { id_conversation: request.idConversation, id: { gt: request.idMessage }, role: 'user' },
      select: messageFields,
    })
  ).filter((m) => addressedTo(m, kind, ownThread));
  const origins = await originsOf([message, ...later], request.idConversation);
  if (origins.get(message.id) !== 'person') throw reject('not_written_by_person', NOT_WRITTEN_MESSAGE);
  if (later.some((m) => m.id_user_author !== idUser || origins.get(m.id) === 'app')) throw reject('not_the_last_message', REPEAT_MESSAGE);

  const user = await prisma.user.findUnique({ where: { id: idUser }, select: { id: true, email: true, isActive: true, role: true } });
  if (!user?.email || user.isActive === false || user.role === 'supplier') throw reject('person_not_allowed');
  trace.email = user.email;
  return { idAgent: agent.id_agent, agentCode: agent.code, idUser: user.id, email: user.email };
}
