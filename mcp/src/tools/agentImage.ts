/**
 * agent_profile_image (WRITE, narrow; 2026-12-30): an agent changes ITS OWN profile image when a person
 * asks for it in the message being served.
 *
 * This file decides nothing about permissions. It sends the agent of the KEY and the ids of the message to
 * the app (POST /api/chat/agent/profile-image, same server-to-server secret as the chat push). The app
 * reads who wrote the message and applies the one existing rule (findManagedAgent). There is no argument
 * for the agent, the person, a URL or the image bytes.
 *
 * Default grant to every key with agentCode, read-only ones too: withDefaultAgentImageTool in src/auth.ts.
 */
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { AGENT_IMAGE_FIGURES } from '../agentImageFigures.js';
import type { AuditLogger } from '../audit.js';
import { AGENT_IMAGE_TOOL, agentImageToolDefaultOn, type AuthScope } from '../auth.js';
import { loadNotifyConfig } from './agentMessage.js';

/** The app downloads the attachment and processes it before it answers. */
const TIMEOUT_MS = 60_000;

/** The agent of the key. Only its agentCode counts: the name of a key does not identify an agent. */
const ownCode = (scope: AuthScope): string => (scope.agentCode ?? '').trim().toLowerCase();

/** Every key needs an agentCode. Restricted keys: also listed (explicitly or by default). Unrestricted ones: by the switch. */
export function agentImageToolEnabled(scope: AuthScope, env: NodeJS.ProcessEnv = process.env): boolean {
  if (!ownCode(scope)) return false;
  return scope.allowedTools ? scope.allowedTools.includes(AGENT_IMAGE_TOOL) : agentImageToolDefaultOn(env);
}

export interface AgentImageArgs {
  conversation_id: number;
  message_id: number;
  action: 'photo' | 'figure' | 'remove_photo';
  file_name?: string;
  figure?: string;
}

export type AgentImageOutcome = { kind: 'ok' | 'denied' | 'error'; message: string };

export async function requestAgentImage(
  agentCode: string,
  args: AgentImageArgs,
  env: NodeJS.ProcessEnv = process.env,
  fetchImpl: typeof fetch = fetch
): Promise<AgentImageOutcome> {
  const config = loadNotifyConfig(env);
  if (!config) return { kind: 'error', message: 'El cambio de imagen no está configurado en este entorno. Avise a Tecnología.' };
  const url = new URL('./profile-image', config.url).href;
  try {
    const response = await fetchImpl(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-chat-mcp-secret': config.secret },
      body: JSON.stringify({
        agentCode,
        idConversation: args.conversation_id,
        idMessage: args.message_id,
        action: args.action,
        ...(args.action === 'photo' && args.file_name ? { fileName: args.file_name } : {}),
        ...(args.action === 'figure' && args.figure ? { figure: args.figure } : {}),
      }),
      redirect: 'error',
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const body = (await response.json().catch(() => null)) as { message?: string; error?: string; rejected?: boolean } | null;
    if (response.ok && body?.message) return { kind: 'ok', message: body.message };
    if (body?.rejected && body.error) return { kind: 'denied', message: body.error };
    console.error(`[agent-image] the app answered ${response.status}`);
  } catch (error) {
    console.error('[agent-image] request failed:', (error as Error).message);
  }
  return { kind: 'error', message: 'No se pudo confirmar el cambio de imagen. Revise la imagen actual antes de intentarlo de nuevo.' };
}

interface Ctx {
  scope: AuthScope;
  audit: AuditLogger;
  request?: typeof requestAgentImage;
}

export function registerAgentImageTool(server: McpServer, ctx: Ctx): void {
  if (!agentImageToolEnabled(ctx.scope)) return;
  server.tool(
    AGENT_IMAGE_TOOL,
    'ESCRITURA acotada. Cambia SU PROPIA imagen de perfil en SynerLink, solo cuando la persona se lo pide en el mensaje que atiende. photo: usa una imagen de esta conversación, enviada por esa persona o por usted. Si usted generó la imagen, indique siempre file_name. En un proyecto, sus archivos se publican al terminar el turno: entregue la imagen con su respuesta y cámbiela cuando la persona escriba de nuevo, con el nombre del archivo. Diga siempre qué imagen quedó. figure: elige un dibujo del catálogo. remove_photo: quita la foto subida. Cada mensaje de la persona autoriza un solo cambio, y debe ser el último que usted recibió. Solo lo autoriza un administrador, su responsable o la persona a la que usted está asignado.',
    {
      conversation_id: z.number().int().positive().describe('conversation_id del mensaje que está atendiendo.'),
      message_id: z.number().int().positive().describe('message_id del mensaje que está atendiendo.'),
      action: z.enum(['photo', 'figure', 'remove_photo']).describe('Qué hacer con su imagen.'),
      file_name: z.string().trim().min(1).max(400).optional().describe('photo: nombre exacto del archivo. Obligatorio si la imagen la generó usted o si está en un mensaje anterior. Sin él, solo se usa la imagen adjunta al mensaje que atiende o la que usted envió después. En un proyecto, una imagen generada queda disponible con el siguiente mensaje de la persona.'),
      figure: z.enum(AGENT_IMAGE_FIGURES).optional().describe('figure: dibujo elegido.'),
    },
    async (args) => {
      const outcome: AgentImageOutcome =
        args.action === 'figure' && !args.figure
          ? { kind: 'denied', message: 'Falta el dibujo. Indique figure.' }
          : await (ctx.request ?? requestAgentImage)(ownCode(ctx.scope), args);
      ctx.audit.log({
        ts: new Date().toISOString(),
        agent: ctx.scope.agent,
        role: ctx.scope.role,
        companyIds: ctx.scope.companyIds,
        tool: AGENT_IMAGE_TOOL,
        // Never the file name, neither here nor inside the text of the app (which goes to the agent).
        params: {
          conversation_id: args.conversation_id,
          message_id: args.message_id,
          action: args.action,
          ...(args.figure ? { figure: args.figure } : {}),
          named_file: Boolean(args.file_name),
        },
        outcome: outcome.kind,
        ...(outcome.kind === 'ok' ? {} : { error: outcome.kind === 'denied' ? 'refused' : 'not confirmed' }),
      });
      return {
        content: [{ type: 'text' as const, text: outcome.kind === 'denied' ? `Rechazado: ${outcome.message}` : outcome.message }],
        ...(outcome.kind === 'ok' ? {} : { isError: true }),
      };
    }
  );
}
