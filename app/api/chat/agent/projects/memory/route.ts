import { NextRequest } from 'next/server';
import { authenticateAgent } from '../../../../../../lib/chat/agent-auth';
import { badRequest, jsonNoStore, readJsonBody, serverError, unauthorized } from '../../../../../../lib/chat/http';
import { assertAgentProjectConversation } from '../../../../../../lib/chat/projects';
import { hoyBogota } from '../../../../../../lib/proyectos/cronograma-rules';
import { applyAgentMemory, MemoryError } from '../../../../../../lib/proyectos/project-memory';
import { validateOperations } from '../../../../../../lib/proyectos/project-memory-rules';

export const dynamic = 'force-dynamic';

/**
 * What an agent learned in one turn of a project.
 *
 *   POST { idConversation, operations: [{ op: 'add', messageId, kind, body, responsible?, date?, replaces? } | { op: 'resolve', messageId, id }] }
 *   Authorization: Bearer <key of the agent with scope "projects">
 *
 * The same gate as the context of the project. Every item names a message of that conversation, so a member can check it.
 */
export async function POST(request: NextRequest) {
  try {
    const agent = await authenticateAgent(request);
    if (!agent) return unauthorized();
    const body = await readJsonBody(request);
    const idConversation = Number(body?.idConversation);
    const conversation = agent.scope === 'projects' && Number.isInteger(idConversation) && idConversation > 0 ? await assertAgentProjectConversation(agent.idAgent, idConversation) : null;
    if (!conversation) return jsonNoStore({ error: 'Conversation not found.' }, { status: 404 });
    const operations = validateOperations(body?.operations, hoyBogota());
    if ('error' in operations) return badRequest(operations.error);
    return jsonNoStore(await applyAgentMemory(conversation.idProject, idConversation, { id: agent.idAgent, name: agent.displayName }, operations.value));
  } catch (error) {
    if (error instanceof MemoryError) return jsonNoStore({ error: error.message }, { status: error.status });
    return serverError('POST /api/chat/agent/projects/memory', error);
  }
}
