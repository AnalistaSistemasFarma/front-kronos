import { jsonNoStore } from '../../../../../../lib/chat/http';
import { withAuthorizedAgent } from '../../../../../../lib/agent-talks/http';
import { acknowledgeQuestion } from '../../../../../../lib/agent-talks/store';

export const dynamic = 'force-dynamic';

/** POST { id, token } → 200 the agent can work; 409 the question expired or another delivery took it. */
export async function POST(request: Request) {
  return withAuthorizedAgent(request, async ({ agent, body, settings }) => {
    const ok = await acknowledgeQuestion(agent.idAgent, Number(body?.id) || 0, String(body?.token ?? '').slice(0, 36), settings);
    return jsonNoStore({ ok }, { status: ok ? 200 : 409 });
  });
}
