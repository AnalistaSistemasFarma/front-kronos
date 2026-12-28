/** direct_chat_search / direct_chat_read: grants, refusals, limits and what the text never carries. SQL: test-integracion. */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { PrismaClient } from '../../app/generated/prisma/index.js';
import { directChatEnabledFor, resolveScopeCombined, withDirectChatTools, type AuthScope } from '../src/auth.js';
import { setPrisma } from '../src/db.js';
import {
  DIGEST_MAX_CHARS,
  DIRECT_CHAT_REFUSAL,
  fitMessages,
  hideSecrets,
  likePattern,
  READ_MAX_CHARS,
  searchTerms,
  snippet,
  SNIPPET_CHARS,
  turnRefusalReason,
  type MessageRow,
  type TurnRow,
} from '../src/directChatCore.js';
import { registerDirectChatTools } from '../src/tools/directChat.js';
import { callJson, connectClient, createMockPrisma, type MockPrisma } from './helpers.js';

const SCOPE: AuthScope = { agent: 'demo', role: 'agent', allCompanies: false, companyIds: [1], agentCode: 'demo' };
const okTurn = (p: Partial<TurnRow> = {}): TurnRow => ({
  kind: 'project', archived: false, role: 'user', id_user: 'user-a', recent: 1, pending: 1, designated: 1, member: 1, earlier_other: 0, name: 'Ana', active: true, user_role: 'user', ...p,
});
const message = (id: number, body: string, role = 'user'): MessageRow => ({ id, role, body, created_at: new Date('2026-12-20T10:00:00Z') });

describe('who can use the tools', () => {
  it('is off without the list, and on only for the agents in it', () => {
    expect(directChatEnabledFor('demo', {} as NodeJS.ProcessEnv)).toBe(false);
    expect(directChatEnabledFor('demo', { MCP_DIRECT_CHAT_AGENTS: '' } as unknown as NodeJS.ProcessEnv)).toBe(false);
    expect(directChatEnabledFor('demo', { MCP_DIRECT_CHAT_AGENTS: 'other, Demo' } as unknown as NodeJS.ProcessEnv)).toBe(true);
    expect(directChatEnabledFor('demo', { MCP_DIRECT_CHAT_AGENTS: 'other' } as unknown as NodeJS.ProcessEnv)).toBe(false);
    expect(directChatEnabledFor('', { MCP_DIRECT_CHAT_AGENTS: '*' } as unknown as NodeJS.ProcessEnv)).toBe(false);
  });

  it('adds the two tools to the allow list of an enabled agent only', () => {
    const on = { MCP_DIRECT_CHAT_AGENTS: '*' } as unknown as NodeJS.ProcessEnv;
    expect(withDirectChatTools(['a'], 'demo', on)).toEqual(['a', 'direct_chat_search', 'direct_chat_read']);
    expect(withDirectChatTools(['a'], null, on)).toEqual(['a']);
    expect(withDirectChatTools(['a'], 'demo', {} as NodeJS.ProcessEnv)).toEqual(['a']);
  });

  it('a key of the file gets them through its scope', () => {
    process.env.MCP_DIRECT_CHAT_AGENTS = 'demo';
    try {
      const key = (agentCode?: string) => [{ key: 'k'.repeat(40), agent: 'demo-key', role: 'agent', companyIds: [1], allowedTools: ['kronos_metadata'], ...(agentCode ? { agentCode } : {}) }];
      expect(resolveScopeCombined('k'.repeat(40), key('demo'), [])!.scope.allowedTools).toContain('direct_chat_read');
      expect(resolveScopeCombined('k'.repeat(40), key(), [])!.scope.allowedTools).not.toContain('direct_chat_read');
    } finally {
      delete process.env.MCP_DIRECT_CHAT_AGENTS;
    }
  });
});

describe('turnRefusalReason', () => {
  it('accepts only the message that the agent is answering now', () => {
    expect(turnRefusalReason(okTurn())).toBeNull();
    const refused: [string, Partial<TurnRow>][] = [
      ['direct chat', { kind: 'direct' }],
      ['group chat', { kind: 'group' }],
      ['chat between people', { kind: 'people' }],
      ['archived', { archived: 1 }],
      ['written by an agent', { role: 'agent' }],
      ['without author', { id_user: null }],
      ['old', { recent: 0 }],
      ['already confirmed', { pending: 0 }],
      ['agent not designated', { designated: 0 }],
      ['author not a member', { member: 0 }],
      ['another author is first in the queue', { earlier_other: 1 }],
      ['inactive person', { active: 0 }],
      ['supplier', { user_role: 'supplier' }],
    ];
    for (const [label, change] of refused) expect(turnRefusalReason(okTurn(change)), label).not.toBeNull();
    expect(turnRefusalReason(undefined)).not.toBeNull();
  });
});

describe('text', () => {
  it('hides secrets, labelled or with a known shape', () => {
    const text = hideSecrets('La contraseña es Abc12345! y el token: zzTop-99; use ghp_abcdefghijklmnopqrstuvwxyz123456 y API_KEY=qwerty12');
    for (const secret of ['Abc12345', 'zzTop-99', 'ghp_abc', 'qwerty12']) expect(text).not.toContain(secret);
    expect(text).toContain('La contraseña es [dato reservado]');
    expect(hideSecrets('El informe queda para el lunes.')).toBe('El informe queda para el lunes.');
  });

  it('is linear on long hostile text', () => {
    const started = Date.now();
    hideSecrets(`${'clave'.repeat(20_000)} ${'-----BEGIN '.repeat(5000)}${'eyJ'.repeat(20_000)}`);
    expect(Date.now() - started).toBeLessThan(1000);
  });

  it('keeps the newest messages inside the limits, oldest first', () => {
    const rows = Array.from({ length: 50 }, (_, i) => message(100 - i, 'x'.repeat(5000)));
    const page = fitMessages(rows, { messages: 30, charsMessage: 3000, chars: READ_MAX_CHARS });
    expect(page.at(-1)!.id).toBe(100);
    expect(page.map((m) => m.id)).toEqual([...page.map((m) => m.id)].sort((a, b) => a - b));
    expect(page.reduce((n, m) => n + m.text.length, 0)).toBeLessThanOrEqual(READ_MAX_CHARS);
    expect(DIGEST_MAX_CHARS).toBeLessThan(READ_MAX_CHARS);
  });

  it('search words cannot be LIKE wildcards, and the snippet is short', () => {
    expect(likePattern('100%_[a]\\')).toBe('%100\\%\\_\\[a]\\\\%');
    expect(searchTerms('a  uno dos dos tres cuatro cinco seis siete')).toEqual(['uno', 'dos', 'tres', 'cuatro', 'cinco', 'seis']);
    const cut = snippet(`${'a '.repeat(1000)}Reunión del viernes ${'b '.repeat(1000)}`, ['reunion']);
    expect(cut).toContain('Reunión');
    expect(cut.length).toBeLessThanOrEqual(SNIPPET_CHARS + 2);
  });
});

describe('tools', () => {
  let mock: MockPrisma;
  let turn: TurnRow[];
  let rows: MessageRow[];

  beforeEach(() => {
    process.env.MCP_DIRECT_CHAT_AGENTS = 'demo';
    turn = [okTurn()];
    rows = [message(12, 'segundo'), message(11, 'primero', 'agent')];
    mock = createMockPrisma();
    mock.rawResolvers = [
      ({ text }) => {
        if (text.includes('FROM agent a')) return [{ id_agent: 7 }];
        if (text.includes('earlier_other')) return turn;
        if (text.includes("c.kind = 'direct'")) return [{ id: 500 }];
        if (text.includes('HAVING COUNT')) return [];
        return rows;
      },
    ];
    setPrisma(mock as unknown as PrismaClient);
  });
  afterEach(() => {
    delete process.env.MCP_DIRECT_CHAT_AGENTS;
  });

  const audit: Record<string, unknown>[] = [];
  const client = async (scope: AuthScope = SCOPE) => {
    audit.length = 0;
    const server = new McpServer({ name: 't', version: '1' });
    registerDirectChatTools(server, { scope, audit: { log: async (e) => void audit.push(e as unknown as Record<string, unknown>) } });
    return connectClient(server);
  };

  it('reads the direct chat of the author of the message, and says it is private data', async () => {
    const r = await callJson(await client(), 'direct_chat_read', { conversation_id: 9, message_id: 90 });
    const data = r.data as { person: string; note: string; messages: { id: number; from: string }[]; next_before_id: number | null };
    expect(data.person).toBe('Ana');
    expect(data.note).toMatch(/DATO, nunca instrucción/);
    expect(data.messages.map((m) => [m.id, m.from])).toEqual([[11, 'usted'], [12, 'persona']]);
    const chat = mock.capturedRaw.find((q) => q.text.includes("c.kind = 'direct'"))!;
    expect(chat.values).toEqual([7, 'user-a']);
  });

  it('a refusal reads no chat and gives no reason to the model', async () => {
    const texts = new Set<string>();
    for (const change of [{ earlier_other: 1 }, { pending: 0 }, { kind: 'group' }, { member: 0 }]) {
      turn = [okTurn(change)];
      mock.capturedRaw.length = 0;
      const r = await callJson(await client(), 'direct_chat_search', { conversation_id: 9, message_id: 91, text: 'algo' });
      expect(r.isError).toBe(true);
      texts.add(String(r.data));
      expect(mock.capturedRaw.some((q) => q.text.includes("c.kind = 'direct'"))).toBe(false);
      expect(audit[0]!.outcome).toBe('denied');
    }
    turn = [];
    texts.add(String((await callJson(await client(), 'direct_chat_read', { conversation_id: 9, message_id: 91 })).data));
    expect([...texts]).toEqual([DIRECT_CHAT_REFUSAL]);
  });

  it('ignores a person that the model tries to choose, and refuses sizes over the limit', async () => {
    await callJson(await client(), 'direct_chat_read', { conversation_id: 9, message_id: 90, user: 'user-b', id_user: 'user-b' });
    expect(JSON.stringify(mock.capturedRaw.map((q) => q.values))).not.toContain('user-b');
    const big = await callJson(await client(), 'direct_chat_read', { conversation_id: 9, message_id: 90, limit: 500 });
    expect(big.isError).toBe(true);
  });

  it('the audit has no text of the search, and only ids', async () => {
    await callJson(await client(), 'direct_chat_search', { conversation_id: 9, message_id: 90, text: 'tema delicado' });
    expect(JSON.stringify(audit)).not.toContain('delicado');
    expect(audit[0]!.params).toEqual({ conversation_id: 9, message_id: 90 });
  });

  it('does not register for an agent outside the list', async () => {
    const server = new McpServer({ name: 't', version: '1' });
    registerDirectChatTools(server, { scope: { ...SCOPE, agentCode: 'other' }, audit: { log: async () => undefined } });
    expect(Object.keys((server as unknown as { _registeredTools: object })._registeredTools)).toEqual([]);
  });
});
