import { jsonNoStore } from '../../../../../../lib/chat/http';
import { withAuthorizedAgent } from '../../../../../../lib/agent-talks/http';
import { report, reportsFor } from '../../../../../../lib/agent-talks/report-service';

export const dynamic = 'force-dynamic';

/**
 * Reports of one agent to another one. The person comes from the message that the agent serves, never from the request.
 *
 * POST { to, topic?, company?, urgent?, text, idConversation, idMessage, idempotencyKey } → { id, status, result, receipt, text, ... }
 *   The receipt is a fixed text of the server. The target does not run and nothing of it comes back.
 * GET ?idConversation=1&idMessage=2&before=9 → { reports[] }   for the agent that receives them; each reading is recorded
 */
export async function POST(request: Request) {
  return withAuthorizedAgent(request, async ({ agent, body, settings }) => jsonNoStore(await report(agent, body, settings)));
}

export async function GET(request: Request) {
  return withAuthorizedAgent(request, async ({ agent, settings }) => {
    const query = new URL(request.url).searchParams;
    const id = (name: string) => Number(query.get(name)) || 0;
    return jsonNoStore({ reports: await reportsFor(agent, id('idConversation'), id('idMessage'), id('before') || null, settings) });
  });
}
