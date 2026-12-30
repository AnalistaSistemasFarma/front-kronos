import { NextRequest } from 'next/server';
import {
  AgentImageRejection,
  changeOwnAgentImage,
  IMAGE_ACTIONS,
  type AgentImageRequest,
  type ImageAction,
} from '../../../../../lib/avatar/agent-request';
import { mcpNotifySecret, verifyMcpNotifySecret } from '../../../../../lib/chat/agent-initiated';
import { badRequest, jsonNoStore, serverError } from '../../../../../lib/chat/http';

export const dynamic = 'force-dynamic';

/**
 * AN ASSISTANT CHANGES ITS OWN PROFILE IMAGE. Internal: only the MCP calls it (tool agent_profile_image).
 *
 *   POST /api/chat/agent/profile-image
 *   x-chat-mcp-secret: <CHAT_MCP_NOTIFY_SECRET>
 *   { agentCode, idConversation, idMessage, action, fileName?, figure? }
 *
 * Same server-to-server secret as initiated-notify; without it the endpoint does not exist (404). It takes
 * no person: lib/avatar/agent-request.ts reads who wrote the message and applies findManagedAgent.
 */

const positive = (value: unknown): value is number => Number.isInteger(value) && (value as number) > 0;
const optionalText = (value: unknown, max: number) => value === undefined || value === null || (typeof value === 'string' && value.length <= max);

function parseBody(raw: string): AgentImageRequest | null {
  let body: Record<string, unknown>;
  try {
    body = JSON.parse(raw) as Record<string, unknown>;
  } catch {
    return null;
  }
  if (!body || typeof body !== 'object') return null;
  const { agentCode, idConversation, idMessage, action, fileName, figure } = body;
  if (typeof agentCode !== 'string' || !agentCode.trim() || agentCode.length > 60) return null;
  if (!positive(idConversation) || !positive(idMessage)) return null;
  if (!IMAGE_ACTIONS.includes(action as ImageAction)) return null;
  if (!optionalText(fileName, 400) || !optionalText(figure, 60)) return null;
  return {
    agentCode: agentCode.trim(),
    idConversation,
    idMessage,
    action: action as ImageAction,
    fileName: (fileName as string | undefined) ?? null,
    figure: (figure as string | undefined) ?? null,
  };
}

export async function POST(request: NextRequest) {
  try {
    const secret = mcpNotifySecret();
    if (!secret) return jsonNoStore({ error: 'No encontrado.' }, { status: 404 });
    if (!verifyMcpNotifySecret(request.headers.get('x-chat-mcp-secret'), secret)) {
      return jsonNoStore({ error: 'No autorizado.' }, { status: 401 });
    }
    const raw = await request.text();
    if (raw.length > 4096) return badRequest('Cuerpo demasiado grande.');
    const parsed = parseBody(raw);
    if (!parsed) return badRequest('Solicitud inválida.');
    // `rejected` tells the MCP that the text is written for the person.
    try {
      return jsonNoStore({ ok: true, ...(await changeOwnAgentImage(parsed)) });
    } catch (error) {
      if (error instanceof AgentImageRejection) return jsonNoStore({ rejected: true, error: error.message }, { status: error.status });
      throw error;
    }
  } catch (error) {
    return serverError('POST /api/chat/agent/profile-image', error);
  }
}
