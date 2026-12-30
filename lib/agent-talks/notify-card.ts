import 'server-only';
import { prisma } from '../prisma';
import { createAndSendNotifications } from '../notifications';

/**
 * Tells the person of an agent that a card waits. It goes through the push of the chat, without the text of the question or the
 * name of the person that asked: a locked phone shows it. A failure stays in the log, because the card is already in the chat.
 */
export async function notifyCard(email: string, idAgent: number): Promise<void> {
  try {
    const agent = await prisma.agent.findUnique({ where: { id_agent: idAgent }, select: { code: true, display_name: true } });
    if (!agent) return;
    await createAndSendNotifications([email], {
      title: agent.display_name,
      body: 'Otro agente necesita su autorización. Toque para revisarla.',
      url: `/process/chat/${encodeURIComponent(agent.code)}`,
      tag: `agent-talk-card-${idAgent}`,
    }, { skipBell: true });
  } catch (error) {
    console.error('[agent-talks] the notice of a card failed:', error);
  }
}
