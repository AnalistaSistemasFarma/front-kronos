import 'server-only';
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
