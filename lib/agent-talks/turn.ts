import 'server-only';
import { originsOf } from '../chat/message-origin';
import { prisma } from '../prisma';

const RECENT_MINUTES = 15;

/** The agent serves this message now: it is recent, or nobody wrote after it. An old message must not start new work. */
export async function isCurrentMessage(idConversation: number, idMessage: number, now = new Date()): Promise<boolean> {
  const message = await prisma.chatMessage.findFirst({ where: { id: idMessage, id_conversation: idConversation, role: 'user' }, select: { created_at: true } });
  if (!message) return false;
  if (now.getTime() - message.created_at.getTime() <= RECENT_MINUTES * 60_000) return true;
  const newer = await prisma.chatMessage.findFirst({ where: { id_conversation: idConversation, role: 'user', id: { gt: idMessage } }, select: { id: true } });
  return newer === null;
}

/** The first words of the messages that the app writes in the name of the person: a meeting recording and a shared mail. */
const WRITTEN_BY_APP = /^\W*(?:Transcripci[oó]n de la reuni[oó]n:|Le comparto un hilo de mi correo\b)/iu;
/** The lines that quote another text. */
const QUOTED = /^[ \t]*>.*$/gm;

/** What the person wrote or dictated in the current message, without the quoted lines. null: an old message, or one that the app wrote. */
export async function textOfPerson(idConversation: number, idMessage: number, now = new Date()): Promise<string | null> {
  if (!(await isCurrentMessage(idConversation, idMessage, now))) return null;
  const message = await prisma.chatMessage.findFirst({
    where: { id: idMessage, id_conversation: idConversation, role: 'user' },
    select: { id: true, body: true, created_at: true, user_agent: true, id_user_author: true },
  });
  if (!message || WRITTEN_BY_APP.test(message.body)) return null;
  if ((await originsOf([message], idConversation)).get(message.id) !== 'person') return null;
  if ((await prisma.meetingRecording.count({ where: { id_message_summary: idMessage } })) > 0) return null;
  return message.body.replace(QUOTED, '').trim();
}
