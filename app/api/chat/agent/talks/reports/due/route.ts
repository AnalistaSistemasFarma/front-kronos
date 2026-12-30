import { jsonNoStore } from '../../../../../../../lib/chat/http';
import { notFound, withAuthorizedAgent } from '../../../../../../../lib/agent-talks/http';
import { dueReports } from '../../../../../../../lib/agent-talks/report-service';
import { markReportsTold } from '../../../../../../../lib/agent-talks/report-store';

export const dynamic = 'force-dynamic';

/**
 * Reports that the agent must tell now: the urgent ones at once, the other ones in one daily summary.
 * GET → { due: [{ idConversation, urgent, reports[] }] }. POST { idConversation, told: [ids] } → until then they come again.
 */
export async function GET(request: Request) {
  return withAuthorizedAgent(request, async ({ agent, settings }) => jsonNoStore({ due: await dueReports(agent, settings) }));
}

export async function POST(request: Request) {
  return withAuthorizedAgent(request, async ({ agent, body }) => {
    const ids = (Array.isArray(body?.told) ? body.told : []).map(Number).filter((n) => Number.isSafeInteger(n) && n > 0).slice(0, 100);
    const ok = ids.length > 0 && (await markReportsTold(agent.idAgent, Number(body?.idConversation) || 0, ids));
    return ok ? jsonNoStore({ ok }) : notFound();
  });
}
