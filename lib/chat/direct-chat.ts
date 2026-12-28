/**
 * Digest of the DIRECT chat of the person who writes a project turn, for the thread bridge
 * (GET /api/chat/agent/projects/context?idConversation=…&idMessage=…). The rules, the checks and the SQL
 * are shared with the kronos MCP tools: mcp/src/directChatCore.ts.
 */
import { directChatDigest, resolveWriter, type DirectChatDb, type DirectChatDigest } from '../../mcp/src/directChatCore';
import { Prisma } from '../../app/generated/prisma';
import { prisma } from '../prisma';

const db: DirectChatDb<Prisma.Sql> = {
  sql: (strings, ...values) => Prisma.sql(strings as string[], ...values),
  query: (query) => prisma.$queryRaw(query),
};

/**
 * null when the message does not prove who writes this turn, or when that person has no direct chat with
 * the agent. The bridge gets the same answer in both cases.
 */
export async function digestForTurn(turn: { idAgent: number; idConversation: number; idMessage: number; since?: number }): Promise<DirectChatDigest | null> {
  const { writer, reason } = await resolveWriter(db, turn);
  if (!writer) {
    console.warn(`[chat/direct-chat] no digest for agent ${turn.idAgent} (conversation ${turn.idConversation}, message ${turn.idMessage}): ${reason}`);
    return null;
  }
  return directChatDigest(db, { idAgent: turn.idAgent, writer, since: turn.since });
}
