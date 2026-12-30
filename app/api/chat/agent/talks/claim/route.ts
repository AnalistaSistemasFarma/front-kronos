import { jsonNoStore } from '../../../../../../lib/chat/http';
import { longPoll, withAuthorizedAgent } from '../../../../../../lib/agent-talks/http';
import { recordPresence } from '../../../../../../lib/agent-talks/store';
import { nextFor } from '../../../../../../lib/agent-talks/service';

export const dynamic = 'force-dynamic';

/**
 * POST ?wait=25 → { question: { payload, signature } | null }. The agent must confirm it with /ack before it works.
 * This call also proves that the agent is connected to the questions.
 */
export async function POST(request: Request) {
  return withAuthorizedAgent(request, async ({ agent, key, settings }) => {
    await recordPresence(agent.idAgent);
    return jsonNoStore({ question: await longPoll(request, () => nextFor(agent, key, settings)) });
  });
}
