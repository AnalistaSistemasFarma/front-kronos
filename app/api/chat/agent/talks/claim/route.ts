import { jsonNoStore } from '../../../../../../lib/chat/http';
import { longPoll, withAuthorizedAgent } from '../../../../../../lib/agent-talks/http';
import { nextFor } from '../../../../../../lib/agent-talks/service';

export const dynamic = 'force-dynamic';

/** POST ?wait=25 → { question: { payload, signature } | null }. The agent must confirm it with /ack before it works. */
export async function POST(request: Request) {
  return withAuthorizedAgent(request, async ({ agent, key, settings }) => jsonNoStore({ question: await longPoll(request, () => nextFor(agent, key, settings)) }));
}
