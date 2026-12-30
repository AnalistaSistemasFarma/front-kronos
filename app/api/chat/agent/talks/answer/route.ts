import { jsonNoStore } from '../../../../../../lib/chat/http';
import { withAuthorizedAgent } from '../../../../../../lib/agent-talks/http';
import { outcomeOf } from '../../../../../../lib/agent-talks/service';
import { finishQuestion } from '../../../../../../lib/agent-talks/store';

export const dynamic = 'force-dynamic';

/** POST { id, token, answer } | { id, token, refused } | { id, token } (failed) → 200 recorded; 409 too late. */
export async function POST(request: Request) {
  return withAuthorizedAgent(request, async ({ agent, body, settings }) => {
    const ok = await finishQuestion(agent.idAgent, Number(body?.id) || 0, String(body?.token ?? '').slice(0, 36), outcomeOf(body), settings);
    return jsonNoStore({ ok }, { status: ok ? 200 : 409 });
  });
}
