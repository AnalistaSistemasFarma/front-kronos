/** chat_approval_check (2026-12-23): written approval in the direct chat of the agent. No real database. */
import { describe, expect, it, vi } from 'vitest';
import { CHAT_APPROVAL_TOOL, resolveScope, scopeFromDbEntry, type AuthScope } from '../src/auth.js';
import { loadConfig } from '../src/config.js';
import { APPROVAL_TEXT_RE, checkApproval, isApproval, type ApprovalRow } from '../src/tools/chatApproval.js';

const TEXT = 'Sí, enviar la invitación.\n\n[autorizacion]: 0A1B2C3D4E';
const scope = (over: Partial<AuthScope> = {}): AuthScope => ({
  agent: 'calendar-approval',
  role: 'reader',
  allCompanies: false,
  companyIds: [3],
  allowedTools: [CHAT_APPROVAL_TOOL],
  agentCode: 'cosmo',
  ...over,
});
const row = (over: Partial<ApprovalRow> = {}): ApprovalRow => ({
  kind: 'direct',
  conv_agent_code: 'cosmo',
  conv_user: 'u1',
  archived: false,
  role: 'user',
  id_user_author: 'u1',
  body: TEXT,
  created_at: new Date('2026-12-23T18:00:00Z'),
  recent: 1,
  email: 'Owner@example.com',
  is_active: true,
  ...over,
});
const args = { conversation_id: 7, message_id: 9, approval_text: TEXT };

describe('chat_approval_check', () => {
  it('approves the exact text of the person in the direct chat, without returning the message', async () => {
    const result = await checkApproval(scope(), args, async () => [row({ body: 'Sí, enviar la invitación.\r\n\r\n[autorizacion]: 0A1B2C3D4E ' })]);
    expect(result).toEqual({ approved: true, author_email: 'owner@example.com', created_at: '2026-12-23T18:00:00.000Z' });
  });

  it.each([
    ['project thread', { kind: 'project' }],
    ['group', { kind: 'group' }],
    ['chat of another agent', { conv_agent_code: 'zoe' }],
    ['written by the agent', { role: 'agent', id_user_author: null }],
    ['author is not the person of the chat', { id_user_author: 'u2' }],
    ['old message', { recent: 0 }],
    ['archived', { archived: 1 }],
    ['inactive person', { is_active: 0 }],
    ['other text', { body: 'sí' }],
    ['text inside a longer message', { body: `no ${TEXT}` }],
  ] as [string, Partial<ApprovalRow>][])('rejects: %s', (_name, over) => {
    expect(isApproval(row(over), 'cosmo', TEXT)).toBe(false);
  });

  it('rejects a missing message, a weak text and a key without the tool, without reading in the last two', async () => {
    const read = vi.fn(async () => [] as ApprovalRow[]);
    expect((await checkApproval(scope(), args, read)).approved).toBe(false);
    expect(read).toHaveBeenCalledTimes(1);
    expect(APPROVAL_TEXT_RE.test('Sí, enviar la invitación.\n\n[autorizacion]: 12')).toBe(false);
    expect((await checkApproval(scope(), { ...args, approval_text: 'ok' }, read)).approved).toBe(false);
    expect((await checkApproval(scope({ allowedTools: undefined }), args, read)).approved).toBe(false);
    expect((await checkApproval(scope({ agentCode: undefined }), args, read)).approved).toBe(false);
    expect(read).toHaveBeenCalledTimes(1);
  });

  it('the key gets nothing else by default, and a database key never gets the tool', () => {
    const key = 'k'.repeat(40);
    const entry = { key, agent: 'calendar-approval', role: 'reader', companyIds: [3], agentCode: 'cosmo', allowedTools: [CHAT_APPROVAL_TOOL] };
    expect(resolveScope(key, [entry] as never)?.allowedTools).toEqual([CHAT_APPROVAL_TOOL]);
    const db = { name: 'x', allCompanies: false, companyIds: [3], agentCode: 'cosmo', allowedTools: [CHAT_APPROVAL_TOOL], canWrite: false };
    expect(scopeFromDbEntry(db as never).allowedTools).not.toContain(CHAT_APPROVAL_TOOL);
  });

  it('the configuration rejects a key with the tool and no agentCode', () => {
    const entry = { key: 'k'.repeat(40), agent: 'x', role: 'reader', companyIds: [3], allowedTools: [CHAT_APPROVAL_TOOL] };
    expect(() => loadConfig({ MCP_API_KEYS: JSON.stringify([entry]) } as never)).toThrow(/agentCode/);
  });
});
