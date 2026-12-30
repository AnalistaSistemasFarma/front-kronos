import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { AGENT_IMAGE_TOOL, resolveScope, scopeFromDbEntry, withDefaultAgentImageTool, type AuthScope } from '../src/auth.js';
import type { DbApiKeyEntry } from '../src/dbKeys.js';
import { KNOWN_TOOLS } from '../src/server.js';
import { registerAgentImageTool, requestAgentImage } from '../src/tools/agentImage.js';
import { registerTools } from '../src/tools/index.js';
import { connectClient } from './helpers.js';

const noopAudit = { log: async () => {} };
const base: AuthScope = { agent: 'nova', role: 'reader', allCompanies: false, companyIds: [8] };
const ENV = { CHAT_MCP_APP_URL: 'http://app.local/', CHAT_MCP_NOTIFY_SECRET: 's'.repeat(40) } as unknown as NodeJS.ProcessEnv;
const args = { conversation_id: 10, message_id: 100, action: 'photo' as const };

const dbEntry = (over: Partial<DbApiKeyEntry> = {}): DbApiKeyEntry => ({
  keyId: 1,
  keyHash: 'a'.repeat(64),
  clientId: 12,
  name: 'Client',
  agentCode: 'nova',
  allCompanies: false,
  companyIds: [3],
  allowedTools: ['proyectos_listar'],
  ...over,
});

async function toolNames(scope: AuthScope): Promise<string[]> {
  const server = new McpServer({ name: 'test', version: '1.0.0' });
  registerTools(server, { scope, audit: noopAudit, maxPageSize: 200, defaultPageSize: 50 });
  const { tools } = await (await connectClient(server)).listTools();
  return tools.map((t) => t.name);
}

beforeEach(() => {
  process.env.MCP_AGENT_IMAGE_TOOL_DEFAULT = 'on';
});
afterEach(() => {
  process.env.MCP_AGENT_IMAGE_TOOL_DEFAULT = 'off';
  vi.restoreAllMocks();
});

describe('which keys get the tool', () => {
  it('a read-only database key gets this tool and no other write', async () => {
    const before = ['proyectos_listar'];
    const scope = scopeFromDbEntry(dbEntry({ canWrite: false }));
    expect(scope.allowedTools).toEqual([...before, AGENT_IMAGE_TOOL]);
    process.env.MCP_AGENT_IMAGE_TOOL_DEFAULT = 'off';
    const without = await toolNames(scopeFromDbEntry(dbEntry({ canWrite: false })));
    process.env.MCP_AGENT_IMAGE_TOOL_DEFAULT = 'on';
    expect((await toolNames(scope)).sort()).toEqual([...without, AGENT_IMAGE_TOOL].sort());
  });

  it('a key without an agent never gets it, even if it lists it', async () => {
    expect(scopeFromDbEntry(dbEntry({ agentCode: null, allowedTools: ['kronos_list_requests', AGENT_IMAGE_TOOL] })).allowedTools).toEqual(['kronos_list_requests']);
    expect(await toolNames({ ...base, allowedTools: ['kronos_list_requests', AGENT_IMAGE_TOOL] })).not.toContain(AGENT_IMAGE_TOOL);
  });

  it('file keys: only with agentCode, unrestricted ones too; not the approval-only key', async () => {
    const key = (over: Record<string, unknown>) => resolveScope('k'.repeat(40), [{ key: 'k'.repeat(40), agent: 'nova', role: 'reader', companyIds: [8], ...over } as never])!;
    expect(key({ agentCode: 'nova', allowedTools: ['kronos_list_requests'] }).allowedTools).toContain(AGENT_IMAGE_TOOL);
    expect(key({ agentCode: 'nova', allowedTools: ['chat_approval_check'] }).allowedTools).toEqual(['chat_approval_check']);
    // The name of a key does not identify an agent.
    expect(await toolNames(key({}))).not.toContain(AGENT_IMAGE_TOOL);
    expect(await toolNames(key({ agentCode: '  ' }))).not.toContain(AGENT_IMAGE_TOOL);
    expect(await toolNames(key({ agentCode: 'nova' }))).toContain(AGENT_IMAGE_TOOL);
  });

  it('the switch turns the default off; an explicit grant is kept and never duplicated', async () => {
    const off = { MCP_AGENT_IMAGE_TOOL_DEFAULT: 'off' } as unknown as NodeJS.ProcessEnv;
    expect(withDefaultAgentImageTool(['a'], 'nova', off)).toEqual(['a']);
    expect(withDefaultAgentImageTool([AGENT_IMAGE_TOOL], 'nova', {} as NodeJS.ProcessEnv)).toEqual([AGENT_IMAGE_TOOL]);
    process.env.MCP_AGENT_IMAGE_TOOL_DEFAULT = 'off';
    expect(await toolNames({ ...base, agentCode: 'nova' })).not.toContain(AGENT_IMAGE_TOOL);
    expect(KNOWN_TOOLS.has(AGENT_IMAGE_TOOL)).toBe(true);
  });
});

describe('request to the app', () => {
  const answer = (status: number, body: unknown) => vi.fn(async () => new Response(JSON.stringify(body), { status }));

  it('sends the agent of the key and the ids, with the secret in the header', async () => {
    const fetchImpl = answer(200, { ok: true, message: 'Listo.' });
    expect(await requestAgentImage('nova', { ...args, file_name: 'a.png', figure: 'zorro' }, ENV, fetchImpl)).toEqual({ kind: 'ok', message: 'Listo.' });
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('http://app.local/api/chat/agent/profile-image');
    expect((init.headers as Record<string, string>)['x-chat-mcp-secret']).toBe('s'.repeat(40));
    expect(JSON.parse(String(init.body))).toEqual({ agentCode: 'nova', idConversation: 10, idMessage: 100, action: 'photo', fileName: 'a.png' });
  });

  it('relays a rejection of the app, but not a technical error', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    expect(await requestAgentImage('nova', args, ENV, answer(403, { rejected: true, error: 'Solo un administrador…' }))).toEqual({ kind: 'denied', message: 'Solo un administrador…' });
    for (const fetchImpl of [answer(401, { error: 'No autorizado.' }), answer(500, { error: 'Internal server error' }), vi.fn(async () => Promise.reject(new Error('timeout')))]) {
      const result = await requestAgentImage('nova', args, ENV, fetchImpl as unknown as typeof fetch);
      expect(result.kind).toBe('error');
      expect(result.message).toContain('No se pudo confirmar');
    }
  });

  it('says when the environment is not configured', async () => {
    const fetchImpl = answer(200, {});
    expect((await requestAgentImage('nova', args, {} as NodeJS.ProcessEnv, fetchImpl)).message).toContain('no está configurado');
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});

describe('the tool', () => {
  async function connect(request: typeof requestAgentImage, log = vi.fn(async () => {})) {
    const server = new McpServer({ name: 'test', version: '1.0.0' });
    registerAgentImageTool(server, { scope: { ...base, agent: 'Client name', agentCode: 'Nova', allowedTools: [AGENT_IMAGE_TOOL] }, audit: { log }, request });
    return { client: await connectClient(server), log };
  }

  it('has no argument for the agent, the person, a URL or the bytes', async () => {
    const { client } = await connect(vi.fn());
    const { tools } = await client.listTools();
    expect(Object.keys(tools[0].inputSchema.properties ?? {}).sort()).toEqual(['action', 'conversation_id', 'figure', 'file_name', 'message_id']);
  });

  it('uses the agent of the key and audits each outcome', async () => {
    const request = vi.fn(async () => ({ kind: 'denied' as const, message: 'Solo un administrador…' }));
    const { client, log } = await connect(request);
    const result = await client.callTool({ name: AGENT_IMAGE_TOOL, arguments: { ...args, agent: 'atlas' } });
    expect(request).toHaveBeenCalledWith('nova', args);
    expect(result).toMatchObject({ isError: true, content: [{ text: 'Rechazado: Solo un administrador…' }] });
    expect(log).toHaveBeenCalledWith(expect.objectContaining({ tool: AGENT_IMAGE_TOOL, outcome: 'denied', error: 'refused' }));
  });

  it('keeps the file name out of the log, also when the answer mentions it', async () => {
    const request = vi.fn(async () => ({ kind: 'denied' as const, message: 'No hay una imagen llamada "private name.png".' }));
    const { client, log } = await connect(request);
    await client.callTool({ name: AGENT_IMAGE_TOOL, arguments: { ...args, file_name: 'private name.png' } });
    expect(log).toHaveBeenCalledWith(expect.objectContaining({ params: { ...args, named_file: true } }));
    expect(JSON.stringify(log.mock.calls)).not.toContain('private name');
  });

  it('explains when a generated image is available in a project', async () => {
    const { client } = await connect(vi.fn());
    const [tool] = (await client.listTools()).tools;
    const fileName = (tool.inputSchema.properties as Record<string, { description: string }>).file_name.description;
    expect(tool.description).toMatch(/En un proyecto.*cuando la persona escriba de nuevo/);
    expect(fileName).toMatch(/Obligatorio si la imagen la generó usted.*siguiente mensaje de la persona/);
  });

  it('a drawing needs its name; an unknown one never leaves the MCP', async () => {
    const request = vi.fn();
    const { client } = await connect(request);
    expect(await client.callTool({ name: AGENT_IMAGE_TOOL, arguments: { ...args, action: 'figure' } })).toMatchObject({ isError: true });
    const unknown = await client.callTool({ name: AGENT_IMAGE_TOOL, arguments: { ...args, action: 'figure', figure: 'dragon' } }).catch(() => ({ isError: true }));
    expect(unknown.isError).toBe(true);
    expect(request).not.toHaveBeenCalled();
  });
});
