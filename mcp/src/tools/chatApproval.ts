/**
 * chat_approval_check (2026-12-23): READ ONLY. Tells another internal connector whether a chat message is the
 * written approval of a person. First use: the calendar write tools of the OLP Microsoft 365 connector,
 * which must not trust the model when it says "the person approved".
 *
 * It answers { approved, author_email, created_at } and never returns the message text. approved = true only if:
 *   - the message exists in that conversation, a person wrote it, and it is at most 30 minutes old;
 *   - the conversation is the DIRECT chat of the agent of the key with that same person (never a project
 *     thread, a group or a chat between people) and it is not archived;
 *   - the text is exactly the approval text (case, extra blanks and a final period are ignored).
 * The caller compares author_email with the person whose approval it needs, and makes the text unguessable
 * (random code) and single-use.
 *
 * Registered ONLY for keys of the FILE (MCP_API_KEYS) that list it in allowedTools and carry agentCode.
 */
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import type { AuditLogger } from '../audit.js';
import { CHAT_APPROVAL_TOOL, type AuthScope } from '../auth.js';
import { Prisma, queryReadOnly } from '../db.js';

export const CHAT_APPROVAL_TOOLS = [CHAT_APPROVAL_TOOL] as const;
export const APPROVAL_MAX_MINUTES = 30;
/**
 * Text posted by the button of an ApprovalCard: a short sentence plus a token of at least 40 random bits.
 * The token is a Markdown reference definition, so the chat does not draw it and nobody types it.
 */
export const APPROVAL_TEXT_RE = /^Sí, [\p{Ll} ]{3,60}\.\n\n\[autorizacion\]: [0-9A-F]{10,32}$/u;

export const chatApprovalArgs = {
  conversation_id: z.number().int().positive().describe('Conversation of the approval message'),
  message_id: z.number().int().positive().describe('Id of the approval message'),
  approval_text: z.string().regex(APPROVAL_TEXT_RE).describe('Exact text posted by the button of the approval card'),
};

export interface ApprovalRow {
  kind: string;
  conv_agent_code: string | null;
  conv_user: string | null;
  archived: boolean | number;
  role: string;
  id_user_author: string | null;
  body: string | null;
  created_at: Date;
  recent: number | boolean;
  email: string | null;
  is_active: boolean | number | null;
}

export function normalizeApproval(text: string | null | undefined): string {
  return String(text ?? '').replace(/\s+/g, ' ').trim().replace(/\.$/, '').toUpperCase();
}

/** PURE: does this message prove the approval in the direct chat of this agent? */
export function isApproval(row: ApprovalRow | undefined, agentCode: string, approvalText: string): boolean {
  if (!row) return false;
  return (
    row.kind === 'direct' &&
    !Number(row.archived) &&
    String(row.conv_agent_code ?? '').toLowerCase() === agentCode.toLowerCase() &&
    row.role === 'user' &&
    Boolean(row.id_user_author) &&
    row.id_user_author === row.conv_user &&
    Boolean(Number(row.recent)) &&
    Boolean(Number(row.is_active)) &&
    Boolean(row.email) &&
    normalizeApproval(row.body) === normalizeApproval(approvalText)
  );
}

export function chatApprovalEnabled(scope: AuthScope): boolean {
  return Boolean(scope.agentCode && scope.allowedTools?.includes(CHAT_APPROVAL_TOOL));
}

type Args = { conversation_id: number; message_id: number; approval_text: string };
type Reader = (sql: Prisma.Sql) => Promise<ApprovalRow[]>;

export async function checkApproval(scope: AuthScope, args: Args, read: Reader = (sql) => queryReadOnly<ApprovalRow>(sql)) {
  const denied = { approved: false, author_email: null, created_at: null };
  if (!chatApprovalEnabled(scope) || !APPROVAL_TEXT_RE.test(args.approval_text)) return denied;
  const rows = await read(Prisma.sql`
    SELECT TOP 1 c.kind, a.code AS conv_agent_code, c.id_user AS conv_user, c.archived, m.role, m.id_user_author,
      m.body, m.created_at,
      CASE WHEN m.created_at > DATEADD(MINUTE, ${-APPROVAL_MAX_MINUTES}, SYSUTCDATETIME()) THEN 1 ELSE 0 END AS recent,
      u.email, u.isActive AS is_active
    FROM chat_message m
    INNER JOIN chat_conversation c ON c.id = m.id_conversation
    LEFT JOIN agent a ON a.id_agent = c.id_agent AND a.is_active = 1
    LEFT JOIN [user] u ON u.id = m.id_user_author
    WHERE m.id = ${args.message_id} AND m.id_conversation = ${args.conversation_id}
  `);
  const row = rows[0];
  if (!row || !isApproval(row, String(scope.agentCode), args.approval_text)) return denied;
  return { approved: true, author_email: String(row.email).trim().toLowerCase(), created_at: new Date(row.created_at).toISOString() };
}

export function registerChatApprovalTool(server: McpServer, ctx: { scope: AuthScope; audit: AuditLogger }): void {
  if (!chatApprovalEnabled(ctx.scope)) return;
  server.tool(
    CHAT_APPROVAL_TOOL,
    'LECTURA. Uso interno entre conectores: comprueba si un mensaje del chat directo del agente es la aprobación escrita de la persona, con el texto exacto. No devuelve el contenido del mensaje.',
    chatApprovalArgs,
    async (args) => {
      const base = {
        ts: new Date().toISOString(),
        agent: ctx.scope.agent,
        role: ctx.scope.role,
        companyIds: ctx.scope.companyIds,
        tool: CHAT_APPROVAL_TOOL,
        params: { conversation_id: args.conversation_id, message_id: args.message_id },
      };
      try {
        const result = await checkApproval(ctx.scope, args);
        await ctx.audit.log({ ...base, outcome: result.approved ? 'ok' : 'denied', rows: result.approved ? 1 : 0 });
        return { content: [{ type: 'text' as const, text: JSON.stringify(result) }] };
      } catch (err) {
        await ctx.audit.log({ ...base, outcome: 'error', error: (err as Error).message });
        return { isError: true, content: [{ type: 'text' as const, text: 'Error: no se pudo comprobar la aprobación.' }] };
      }
    }
  );
}
