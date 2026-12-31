import { jsonNoStore } from '../../../../../lib/chat/http';
import { longPoll, notFound, withAuthorizedAgent } from '../../../../../lib/agent-talks/http';
import { TOPICS } from '../../../../../lib/agent-talks/rules';
import { ask } from '../../../../../lib/agent-talks/service';
import { agentsFor, permissionsFrom, readResult, withDefaults } from '../../../../../lib/agent-talks/store';

export const dynamic = 'force-dynamic';

const OPEN = ['pending', 'claimed', 'working'];

/**
 * Questions of one agent to another one. The person comes from the message that the agent serves, never from the request.
 *
 * GET                  → { defaultAccess, topics[], permissions[], agents[], reportTo[] }   what this agent may ask, whom, and who gets its reports.
 *                        A permission with `byDefault` has no stored row, or one that says the same: it is open because `defaultAccess` is 'open'
 * GET ?id=7&wait=25    → { id, status, result, answer }     only the agent that asked; waits while the question is open
 * POST { to, topic, company?, question, idConversation, idMessage, idempotencyKey } → { id, status, result, answer }
 */
export async function GET(request: Request) {
  return withAuthorizedAgent(request, async ({ agent, settings }) => {
    const raw = new URL(request.url).searchParams.get('id');
    if (raw === null) {
      const permissions = await permissionsFrom(agent.idAgent);
      const { agents, reportTo } = await agentsFor(agent.idAgent, permissions, settings);
      return jsonNoStore({
        defaultAccess: settings.openByDefault ? 'open' : 'closed',
        topics: TOPICS.map(({ id, label, byCompany, explicit }) => ({ id, label, byCompany, explicit })),
        permissions: settings.openByDefault ? withDefaults(permissions, agents) : permissions,
        agents: agents.map(({ code, name, connected }) => ({ code, name, connected })), reportTo,
      });
    }
    const id = Number(raw);
    if (!Number.isSafeInteger(id) || id < 1) return notFound();
    let last = await readResult(agent.idAgent, id);
    if (!last) return notFound();
    if (OPEN.includes(last.status)) {
      await longPoll(request, async () => {
        last = await readResult(agent.idAgent, id);
        return last && OPEN.includes(last.status) ? null : true;
      });
    }
    return last ? jsonNoStore(last) : notFound();
  });
}

export async function POST(request: Request) {
  return withAuthorizedAgent(request, async ({ agent, body, settings }) => jsonNoStore(await ask(agent, body, settings)));
}
