import { NextRequest } from 'next/server';
import { AccessError, signedAccess } from '../../../../../lib/agent-access/store';
import { authenticateAgent } from '../../../../../lib/chat/agent-auth';
import { extractBearer } from '../../../../../lib/chat/agent-keys';
import { jsonNoStore, serverError, unauthorized } from '../../../../../lib/chat/http';

export const dynamic = 'force-dynamic';

/** GET → { payload, signature }: the published permissions of the agent that calls, signed with its own key. */
export async function GET(request: NextRequest) {
  try {
    const agent = await authenticateAgent(request);
    const key = extractBearer(request.headers.get('authorization'));
    if (!agent || !key) return unauthorized();
    return jsonNoStore(await signedAccess(agent.idAgent, key));
  } catch (error) {
    if (error instanceof AccessError) return jsonNoStore({ error: error.message }, { status: error.status });
    return serverError('GET /api/chat/agent/access', error);
  }
}
