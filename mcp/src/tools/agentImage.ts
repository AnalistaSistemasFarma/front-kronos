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
import { codigoAgente } from '../proyectos/nucleo.js';
import { loadNotifyConfig } from './agentMessage.js';

/** The app downloads the attachment and processes it before it answers. */
const TIMEOUT_MS = 60_000;

/** Restricted keys: listed (explicitly or by default) and with agentCode. Unrestricted file keys: by the switch. */
export function agentImageToolEnabled(scope: AuthScope, env: NodeJS.ProcessEnv = process.env): boolean {
  if (scope.allowedTools) return scope.allowedTools.includes(AGENT_IMAGE_TOOL) && Boolean(scope.agentCode);
  return agentImageToolDefaultOn(env) && Boolean(codigoAgente(scope));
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
    'ESCRITURA acotada. Cambia SU PROPIA imagen de perfil en SynerLink, solo cuando la persona se lo pide en el mensaje que atiende. photo: usa una imagen ya adjunta en esta conversación por esa persona o por usted (si la generó, envíela primero con su respuesta). figure: elige un dibujo del catálogo. remove_photo: quita la foto y vuelve el dibujo. Solo lo autoriza un administrador, su responsable o la persona a la que usted está asignado.',
    {
      conversation_id: z.number().int().positive().describe('conversation_id del mensaje que está atendiendo.'),
      message_id: z.number().int().positive().describe('message_id del mensaje que está atendiendo.'),
      action: z.enum(['photo', 'figure', 'remove_photo']).describe('Qué hacer con su imagen.'),
      file_name: z.string().trim().min(1).max(400).optional().describe('photo: nombre exacto del adjunto. Sin él, la imagen más reciente de las últimas 24 horas.'),
      figure: z.enum(AGENT_IMAGE_FIGURES).optional().describe('figure: dibujo elegido.'),
    },
    async (args) => {
      const outcome: AgentImageOutcome =
        args.action === 'figure' && !args.figure
          ? { kind: 'denied', message: 'Falta el dibujo. Indique figure.' }
          : await (ctx.request ?? requestAgentImage)(codigoAgente(ctx.scope), args);
      ctx.audit.log({
        ts: new Date().toISOString(),
        agent: ctx.scope.agent,
        role: ctx.scope.role,
        companyIds: ctx.scope.companyIds,
        tool: AGENT_IMAGE_TOOL,
        params: { ...args },
        outcome: outcome.kind,
        ...(outcome.kind === 'ok' ? {} : { error: outcome.message }),
      });
      return {
        content: [{ type: 'text' as const, text: outcome.kind === 'denied' ? `Rechazado: ${outcome.message}` : outcome.message }],
        ...(outcome.kind === 'ok' ? {} : { isError: true }),
      };
    }
  );
}
