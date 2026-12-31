/**
 * The agent reads projects to answer a question of another agent: the question and its token are the
 * proof of the turn, and the person of that question is the reader.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { PrismaClient } from '../../app/generated/prisma/index.js';
import { setPrisma } from '../src/db.js';
import type { AuthScope } from '../src/auth.js';
import { QUESTION_REJECTED } from '../src/proyectos/agentQuestion.js';
import { registerProyectosTools } from '../src/tools/proyectos.js';
import { callJson, connectClient, createMockPrisma, type CapturedRawQuery, type MockPrisma } from './helpers.js';

const SCOPE: AuthScope = { agent: 'kepler', role: 'agent', allCompanies: false, companyIds: [3], agentCode: 'kepler' };
const TOKEN = '5b0c0a52-7d3e-4c52-9f7a-0a1b2c3d4e5f';
const PROOF = { agent_question_id: 31, agent_question_token: TOKEN };
const READ_TOOLS = ['proyectos_listar', 'proyecto_detalle', 'proyecto_historial', 'proyecto_prs', 'proyecto_calendario', 'proyecto_cronograma'];
const norm = (q: CapturedRawQuery) => q.text.replace(/\s+/g, ' ');
const permission = { id_to: 27, is_blocked: false, all_topics: false, topics_json: '[{"topic":"projects","companies":null}]', is_live: 1 };

let mock: MockPrisma;
let questions: Array<Record<string, unknown>>;
let permissions: Array<Record<string, unknown>>;
let access: Array<Record<string, unknown>>;
let audited: unknown[];
const queries = () => mock.capturedRaw.map(norm);

beforeEach(() => {
  vi.stubEnv('AGENT_TALKS', 'on');
  vi.stubEnv('AGENT_TALKS_PROTECTED', 'boss');
  vi.stubEnv('AGENT_TALKS_PEOPLE', 'u-asker');
  vi.stubEnv('AGENT_TALKS_DEFAULT', 'open');
  questions = [{ id_from: 9, id_person: 'u-asker', id_conversation: 700, company: null, route: 'direct', lease_token: TOKEN, name: 'Asker', email: 'asker@example.com' }];
  permissions = [];
  access = [{ id_agent: null, company: 'LABORATORIOS RYAN S.A.' }, { id_agent: 9, company: null }, { id_agent: 27, company: null }];
  audited = [];
  mock = createMockPrisma();
  mock.rawResolvers = [
    (q) => {
      const text = norm(q);
      if (/FROM agent a WHERE LOWER\(a\.code\)/.test(text)) return [{ id_agent: 27, code: 'kepler', display_name: 'Kepler', id_subprocess: 90 }];
      if (/FROM agent_talk_request r/.test(text)) return questions;
      if (/SELECT NULL AS id_agent, c\.company/.test(text)) return access;
      if (/FROM agent_talk_permission p/.test(text)) return permissions;
      if (/FROM chat_project p INNER JOIN chat_project_member m/.test(text)) {
        expect(q.values[0]).toBe('u-asker');
        expect(text).toMatch(/chat_project_agent pa WHERE pa\.id_project = p\.id_project AND pa\.id_agent =/);
        return [{ id_project: 22, name: 'Plan', description: null, id_company: 3, company: 'C', role: 'owner', ultima: null, updated_at: null }];
      }
      return undefined;
    },
  ];
  setPrisma(mock as unknown as PrismaClient);
});
afterEach(() => vi.unstubAllEnvs());

async function client() {
  const server = new McpServer({ name: 't', version: '1' });
  registerProyectosTools(server, { scope: SCOPE, audit: { log: async (entry: unknown) => { audited.push(entry); } } } as never);
  return connectClient(server);
}
const list = async (args: Record<string, unknown> = PROOF) => callJson(await client(), 'proyectos_listar', args);

describe('a question of another agent as the proof of the turn', () => {
  it('reads the projects of the person of the question, with her normal gate', async () => {
    const answer = await list();
    expect(answer.isError).toBeFalsy();
    expect(JSON.stringify(answer)).toContain('Plan');
    expect(queries().some((q) => /FROM chat_project p LEFT JOIN|FROM agent_profile|FROM agent_memory_setting/.test(q))).toBe(false);
  });
  it('asks only for an open question about projects, addressed to the agent of the key', async () => {
    await list();
    const query = mock.capturedRaw.find((q) => norm(q).includes('FROM agent_talk_request r'))!;
    expect(query.values).toEqual([31, 27, 'projects']);
    for (const condition of ['r.id_request =', 'r.id_to =', 'r.topic =', 'r.expires_at > SYSUTCDATETIME()', "r.status = 'working'", 'r.lease_until > SYSUTCDATETIME()', 'u.isActive = 1']) expect(norm(query)).toContain(condition);
  });
  it('checks on each read that the person can still use the two agents', async () => {
    await list();
    await list();
    const checks = mock.capturedRaw.filter((q) => norm(q).includes('SELECT NULL AS id_agent, c.company'));
    expect(checks).toHaveLength(2);
    expect(checks[0].values).toEqual(['u-asker', '/process/chat', 'u-asker', 9, 27]);
    for (const condition of ['a.is_active = 1', 'suc.id_subprocess = a.id_subprocess', 'ac.id_agent = a.id_agent AND ac.id_company = cu.id_company']) expect(norm(checks[0])).toContain(condition);
  });
  it('reads when the person works in the company of the question', async () => {
    questions[0].company = 'RYAN';
    expect((await list()).isError).toBeFalsy();
  });
  it('never sends or records the token', async () => {
    await list();
    expect(JSON.stringify(mock.capturedRaw.map((q) => q.values))).not.toContain(TOKEN);
    expect(JSON.stringify(mock.capturedWrite)).not.toContain(TOKEN);
    expect(audited.length).toBeGreaterThan(0);
    expect(JSON.stringify(audited)).not.toContain(TOKEN);
    expect(JSON.stringify(audited)).toContain('[oculto]');
  });
  const cases: Array<[string, () => void]> = [
    ['another token', () => { questions[0].lease_token = 'another'; }],
    ['a question without a token', () => { questions[0].lease_token = null; }],
    ['a question that is not open or not for this agent', () => { questions = []; }],
    ['a person outside the list', () => vi.stubEnv('AGENT_TALKS_PEOPLE', 'u-other')],
    ['the function turned off', () => vi.stubEnv('AGENT_TALKS', 'off')],
    ['a protected agent', () => vi.stubEnv('AGENT_TALKS_PROTECTED', 'kepler')],
    ['no permission while closed by default', () => vi.stubEnv('AGENT_TALKS_DEFAULT', undefined)],
    ['a block of the pair', () => { permissions = [{ ...permission, is_blocked: true }]; }],
    ['a block of the agent', () => { permissions = [{ ...permission, id_to: null, is_blocked: true }]; }],
    ['a permission that ended', () => { permissions = [{ ...permission, is_live: 0 }]; }],
    ['a person without the chat', () => { access = access.filter((r) => r.id_agent !== null); }],
    ['a person that lost the agent that asks', () => { access = access.filter((r) => r.id_agent !== 9); }],
    ['a person that lost the agent that answers', () => { access = access.filter((r) => r.id_agent !== 27); }],
    ['a person without any access', () => { access = []; }],
    ['a person outside the company of the question', () => { questions[0].company = 'KELAB'; }],
    ['a company without a known name', () => { questions[0].company = 'RYAN'; access[0].company = 'OTHER'; }],
    ['a permission for another topic', () => { permissions = [{ ...permission, topics_json: '[{"topic":"sales","companies":null}]' }]; }],
  ];
  it.each(cases)('refuses %s with one text and reads no project', async (_name, change) => {
    change();
    const answer = await list();
    expect(answer.isError).toBe(true);
    expect(JSON.stringify(answer)).toContain(QUESTION_REJECTED);
    expect(queries().some((q) => q.includes('FROM chat_project p'))).toBe(false);
  });
  it('works with a stored permission while closed by default', async () => {
    vi.stubEnv('AGENT_TALKS_DEFAULT', 'closed');
    permissions = [permission];
    expect((await list()).isError).toBeFalsy();
  });
  it.each([[{ agent_question_id: 31 }], [{ agent_question_token: TOKEN }]])('needs both values, also with a message: %j', async (part) => {
    const answer = await list({ ...part, conversation_id: 900, message_id: 1 });
    expect(answer.isError).toBe(true);
    expect(queries().some((q) => /FROM (chat_message|chat_project|agent_talk_request)/.test(q))).toBe(false);
  });
  it('does not fall back to the message when the question fails', async () => {
    questions = [];
    expect((await list({ ...PROOF, conversation_id: 900, message_id: 1 })).isError).toBe(true);
    expect(queries().some((q) => q.includes('FROM chat_message'))).toBe(false);
  });
  it('only the tools that read accept the question', async () => {
    const { tools } = await (await client()).listTools();
    const accepting = tools.filter((tool) => 'agent_question_id' in (tool.inputSchema.properties ?? {}));
    expect(accepting.map((tool) => tool.name).sort()).toEqual([...READ_TOOLS].sort());
    expect(accepting.every((tool) => 'agent_question_token' in (tool.inputSchema.properties ?? {}))).toBe(true);
  });
});
