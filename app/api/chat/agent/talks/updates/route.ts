import { jsonNoStore } from '../../../../../../lib/chat/http';
import { withAuthorizedAgent } from '../../../../../../lib/agent-talks/http';
import { lateFor } from '../../../../../../lib/agent-talks/service';
import { markTold } from '../../../../../../lib/agent-talks/store';

export const dynamic = 'force-dynamic';

/**
 * Results of the questions that waited for an authorization.
 * GET → { results[] }. POST { told: id } → the agent already told the person; until then the result comes again.
 */
export async function GET(request: Request) {
  return withAuthorizedAgent(request, async ({ agent, settings }) => jsonNoStore({ results: await lateFor(agent, settings) }));
}

export async function POST(request: Request) {
  return withAuthorizedAgent(request, async ({ agent, body }) => {
    const ok = await markTold(agent.idAgent, Number(body?.told) || 0);
    return jsonNoStore({ ok }, { status: ok ? 200 : 404 });
  });
}
