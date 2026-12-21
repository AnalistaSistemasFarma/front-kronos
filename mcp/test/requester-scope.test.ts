import { describe, it, expect, beforeEach } from 'vitest';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { registerTools } from '../src/tools/index.js';
import { setPrisma } from '../src/db.js';
import type { AuthScope } from '../src/auth.js';
import type { AuditEvent } from '../src/audit.js';
import { loadConfig } from '../src/config.js';
import { ProyectosRechazo } from '../src/proyectos/nucleo.js';
import {
  createReadScopeStore,
  EMPTY_READ_SCOPE_CONFIG,
  REQUESTER_NOT_VISIBLE,
  REQUESTER_TURN_REQUIRED,
  RESTRICTED_DOCUMENTS,
  resolveReadGate,
  resolveReadScopeMode,
  RequesterScopeRejection,
  requestVisibilitySql,
  SENSITIVE_NAME_PATTERNS,
  ticketVisibilitySql,
  type ReadGate,
  type ReadScopeConfig,
  type RequesterPerson,
  type RoleScope,
} from '../src/requesterScope.js';
import { callJson, connectClient, createMockPrisma, type MockPrisma } from './helpers.js';

const scope: AuthScope = { agent: 'nancy-key', role: 'reader', allCompanies: false, companyIds: [1, 3], agentCode: 'nancy' };

const person: RequesterPerson = {
  idUser: 'user-qa-1',
  email: 'qa.one@example.com',
  name: 'QA One',
  boardCompanyIds: [3],
  pharmacovigilanceCompanyIds: [],
  isHelpDeskTechnician: false,
};
const noRole: RoleScope = {
  agentCode: 'nancy',
  roleName: null,
  allowedProcessIds: null,
  allowedCategoryIds: null,
  includeHelpDesk: true,
  sensitiveProcessIds: [77],
  sensitiveCategoryIds: [],
};
const requesterGate: ReadGate = { mode: 'requester', person, role: noRole };

function configWith(rows: Record<string, Partial<{ mode: 'company' | 'requester' | 'system'; allowedProcessIds: number[]; allowedCategoryIds: number[]; includeHelpDesk: boolean; roleName: string }>>): ReadScopeConfig {
  const byAgent = new Map();
  for (const [code, r] of Object.entries(rows)) {
    byAgent.set(code, {
      mode: r.mode ?? 'requester',
      roleName: r.roleName ?? null,
      includeHelpDesk: r.includeHelpDesk ?? true,
      allowedProcessIds: r.allowedProcessIds ?? [],
      allowedCategoryIds: r.allowedCategoryIds ?? [],
    });
  }
  return { byAgent, sensitiveProcessIds: [], sensitiveCategoryIds: [], pharmacovigilanceModule: true };
}

let mock: MockPrisma;
let events: AuditEvent[];

function build(gate: ReadGate | (() => Promise<ReadGate>)) {
  const server = new McpServer({ name: 'test', version: '1.0.0' });
  registerTools(server, {
    scope,
    audit: { log: async (e) => void events.push(e) },
    maxPageSize: 200,
    defaultPageSize: 50,
    resolveGate: typeof gate === 'function' ? gate : async () => gate,
  });
  return server;
}

function sqlOf(fragment: string) {
  return mock.capturedRaw.find((q) => q.text.includes(fragment));
}

beforeEach(() => {
  mock = createMockPrisma();
  events = [];
  // @ts-expect-error partial mock
  setPrisma(mock);
});

describe('read scope mode (per key flag)', () => {
  it('defaults to company scope', () => {
    expect(resolveReadScopeMode(scope, EMPTY_READ_SCOPE_CONFIG, {})).toBe('company');
  });
  it('takes the database row of the agent code', () => {
    expect(resolveReadScopeMode(scope, configWith({ nancy: { mode: 'requester' } }), {})).toBe('requester');
    expect(resolveReadScopeMode(scope, configWith({ other: { mode: 'requester' } }), {})).toBe('company');
  });
  it('the file key setting wins over the database', () => {
    expect(resolveReadScopeMode({ ...scope, readScope: 'system' }, configWith({ nancy: { mode: 'requester' } }), {})).toBe('system');
  });
  it('honours the env default and the kill switch', () => {
    expect(resolveReadScopeMode(scope, EMPTY_READ_SCOPE_CONFIG, { MCP_READ_SCOPE_DEFAULT: 'requester' })).toBe('requester');
    expect(
      resolveReadScopeMode(scope, configWith({ nancy: { mode: 'requester' } }), { MCP_REQUESTER_SCOPE_ENABLED: 'false' })
    ).toBe('company');
  });
  it('the key file accepts readScope', () => {
    const cfg = loadConfig({
      MCP_API_KEYS: JSON.stringify([{ key: 'k'.repeat(20), agent: 'orus', companyIds: '*', readScope: 'system' }]),
    } as NodeJS.ProcessEnv);
    expect(cfg.apiKeys[0]!.readScope).toBe('system');
  });
});

describe('resolveReadGate', () => {
  const deps = (config: ReadScopeConfig, over: Partial<Parameters<typeof resolveReadGate>[2]> = {}) => ({
    getConfig: async () => config,
    resolveTurn: async () => ({ concesion: { idUser: person.idUser } }),
    loadPerson: async () => person,
    env: {},
    ...over,
  });

  it('company mode does not need the turn', async () => {
    await expect(resolveReadGate(scope, {}, deps(EMPTY_READ_SCOPE_CONFIG))).resolves.toEqual({ mode: 'company' });
  });
  it('requester mode without the turn ids is rejected in Spanish', async () => {
    await expect(resolveReadGate(scope, {}, deps(configWith({ nancy: {} })))).rejects.toThrow(REQUESTER_TURN_REQUIRED);
  });
  it('an unverifiable turn is rejected, never widened to the company scope', async () => {
    const d = deps(configWith({ nancy: {} }), {
      resolveTurn: async () => {
        throw new ProyectosRechazo('No autorizado: no pude comprobar quién le escribe.');
      },
    });
    await expect(resolveReadGate(scope, { conversation_id: 5, message_id: 9 }, d)).rejects.toBeInstanceOf(RequesterScopeRejection);
  });
  it('an inactive person is rejected', async () => {
    const d = deps(configWith({ nancy: {} }), { loadPerson: async () => null });
    await expect(resolveReadGate(scope, { conversation_id: 5, message_id: 9 }, d)).rejects.toThrow(/no está activa/);
  });
  it('without a role allowlist the role scope is "not sensitive"', async () => {
    const g = await resolveReadGate(scope, { conversation_id: 5, message_id: 9 }, deps(configWith({ nancy: {} })));
    expect(g.mode).toBe('requester');
    if (g.mode === 'requester') expect(g.role.allowedProcessIds).toBeNull();
  });
  it('with a role allowlist only those processes are allowed', async () => {
    const g = await resolveReadGate(scope, { conversation_id: 5, message_id: 9 }, deps(configWith({ nancy: { allowedProcessIds: [10, 11], roleName: 'finance' } })));
    if (g.mode !== 'requester') throw new Error('expected requester');
    expect(g.role.allowedProcessIds).toEqual([10, 11]);
    expect(g.role.roleName).toBe('finance');
  });
  it('a config that never loaded keeps the file and env settings', async () => {
    const d = deps(EMPTY_READ_SCOPE_CONFIG, { getConfig: async () => Promise.reject(new Error('db down')) });
    await expect(resolveReadGate(scope, {}, d)).resolves.toEqual({ mode: 'company' });
    await expect(resolveReadGate({ ...scope, readScope: 'requester' }, {}, d)).rejects.toThrow(REQUESTER_TURN_REQUIRED);
  });
});

describe('read scope store', () => {
  it('keeps the last good config on a load error and fails closed before the first load', async () => {
    let t = 0;
    let fail = true;
    const good = configWith({ nancy: {} });
    const store = createReadScopeStore({ now: () => t, ttlMs: 10, load: async () => (fail ? Promise.reject(new Error('x')) : good) });
    await expect(store.get()).rejects.toThrow('x');
    fail = false;
    await expect(store.get()).resolves.toBe(good);
    fail = true;
    t = 100;
    await expect(store.get()).resolves.toBe(good);
  });
});

describe('visibility SQL', () => {
  it('company mode adds nothing', () => {
    expect(requestVisibilitySql({ mode: 'company' }).sql).toBe('1 = 1');
    expect(ticketVisibilitySql({ mode: 'system' }).sql).toBe('1 = 1');
  });
  it('request visibility mirrors the UI rules with the person id as a parameter', () => {
    const q = requestVisibilitySql(requesterGate);
    for (const part of ['id_requester', 'task_request_general', 'user_process_category_request_general', 'user_category_request_general', 'viewers_process_category', 'preparers_process_category', 'module_key']) {
      expect(q.sql).toContain(part);
    }
    expect(q.values).toContain(person.idUser);
    expect(q.values).toContain(3); // board company
    expect(q.sql).not.toContain(person.idUser);
  });
  it('without role scope it excludes sensitive processes (patterns + explicit list)', () => {
    const q = requestVisibilitySql(requesterGate);
    expect(q.sql).toContain('NOT');
    expect(q.values).toEqual(expect.arrayContaining([...SENSITIVE_NAME_PATTERNS, 77]));
  });
  it('with a role allowlist it uses only the allowlist', () => {
    const q = requestVisibilitySql({ mode: 'requester', person, role: { ...noRole, allowedProcessIds: [10], allowedCategoryIds: [] } });
    expect(q.sql).toContain('rl_pc.id IN');
    expect(q.values).toContain(10);
    expect(q.values).not.toContain('%n_mina%');
  });
  it('cases: technicians see all; others only their own or assigned; role can exclude help desk', () => {
    expect(ticketVisibilitySql({ mode: 'requester', person: { ...person, isHelpDeskTechnician: true }, role: noRole }).sql).toBe('1 = 1');
    const own = ticketVisibilitySql(requesterGate);
    expect(own.sql).toContain('id_technical');
    expect(own.values).toEqual(expect.arrayContaining([person.email, person.idUser]));
    expect(ticketVisibilitySql({ mode: 'requester', person, role: { ...noRole, includeHelpDesk: false } }).sql).toBe('1 = 0');
  });
});

describe('tools in requester mode', () => {
  it('kronos_list_requests keeps the company clause and adds the person scope', async () => {
    const client = await connectClient(build(requesterGate));
    await callJson(client, 'kronos_list_requests', { conversation_id: 1, message_id: 2 });
    const q = sqlOf('FROM requests_general');
    expect(q!.text).toContain('rg.id_company IN');
    expect(q!.text).toContain('pt_t.id_assigned');
    expect(q!.values).toContain(person.idUser);
    expect(events[0]).toMatchObject({ outcome: 'ok', readScope: 'requester', onBehalfOf: person.idUser });
  });

  it('kronos_get_request of a request the person cannot see is denied and audited', async () => {
    const client = await connectClient(build(requesterGate));
    const res = await callJson(client, 'kronos_get_request', { id: 99, conversation_id: 1, message_id: 2 });
    expect(res.isError).toBe(true);
    expect(JSON.stringify(res.raw)).toContain(REQUESTER_NOT_VISIBLE.slice(0, 40));
    expect(events[0]).toMatchObject({ outcome: 'denied', onBehalfOf: person.idUser });
  });

  it('a gate rejection (no turn) is audited as denied', async () => {
    const client = await connectClient(
      build(async () => {
        throw new RequesterScopeRejection(REQUESTER_TURN_REQUIRED);
      })
    );
    const res = await callJson(client, 'kronos_list_tickets', {});
    expect(res.isError).toBe(true);
    expect(events[0]).toMatchObject({ outcome: 'denied', readScope: 'requester' });
    expect(mock.capturedRaw.find((q) => q.text.includes('FROM [case]'))).toBeUndefined();
  });

  it('kronos_list_tickets and kronos_search add the case scope', async () => {
    const client = await connectClient(build(requesterGate));
    await callJson(client, 'kronos_list_tickets', { conversation_id: 1, message_id: 2 });
    expect(sqlOf('FROM [case]')!.text).toContain('tk_s.id_subprocess_user_company');
    mock.capturedRaw = [];
    await callJson(client, 'kronos_search', { conversation_id: 1, message_id: 2 });
    expect(sqlOf('FROM [case]')!.text).toContain('tk_s.id_subprocess_user_company');
    expect(sqlOf('FROM requests_general')!.text).toContain('pt_t.id_assigned');
  });

  it('notes, tasks and form fields are filtered through the request scope', async () => {
    const client = await connectClient(build(requesterGate));
    await callJson(client, 'kronos_list_request_notes', { conversation_id: 1, message_id: 2 });
    expect(sqlOf('vw_notas_solicitudes')!.text).toContain('pt_t.id_assigned');
    await callJson(client, 'kronos_list_request_tasks', { conversation_id: 1, message_id: 2 });
    expect(sqlOf('trg.id_request_general AS id_request')!.text).toContain('pt_t.id_assigned');
    const res = await callJson(client, 'kronos_get_request_fields', { requestId: 5, conversation_id: 1, message_id: 2 });
    expect(res.isError).toBe(true);
  });

  it('attachments of a restricted flow are denied to non participants', async () => {
    mock.rawResolvers = [
      (q) => (q.text.includes('AS restricted') ? [{ restricted: 1, participant: 0 }] : undefined),
      (q) => (q.text.includes('rg.url AS folder_url') ? [{ id: 5, subject: 's', id_process_category: 1, id_company: 3, company: 'X' }] : undefined),
    ];
    const client = await connectClient(build(requesterGate));
    const res = await callJson(client, 'kronos_list_attachments', { requestId: 5, conversation_id: 1, message_id: 2 });
    expect(res.isError).toBe(true);
    expect(JSON.stringify(res.raw)).toContain(RESTRICTED_DOCUMENTS.slice(0, 40));
  });

  it('kronos_list_users never returns ID numbers or phones on behalf of a person', async () => {
    mock.rawRows.user = [{ id: 'u', name: 'N', email: 'e@x.com', identification: '123', phone: '300' }];
    const client = await connectClient(build(requesterGate));
    const res = await callJson(client, 'kronos_list_users', { conversation_id: 1, message_id: 2 });
    const row = (res.data as { data: Record<string, unknown>[] }).data[0]!;
    expect(row).not.toHaveProperty('identification');
    expect(row).not.toHaveProperty('phone');
  });
});

describe('tools in company mode (flag off) keep their behavior', () => {
  it('no person clause and no turn needed', async () => {
    const client = await connectClient(build({ mode: 'company' }));
    await callJson(client, 'kronos_list_requests', {});
    expect(sqlOf('FROM requests_general')!.text).not.toContain('pt_t.id_assigned');
    mock.rawRows.user = [{ id: 'u', identification: '123' }];
    const res = await callJson(client, 'kronos_list_users', {});
    expect((res.data as { data: Record<string, unknown>[] }).data[0]).toHaveProperty('identification');
  });
});

describe('technovigilance (2026-12-20)', () => {
  it('treats technovigilance reports as health data and opens them only with that subprocess', () => {
    const q = requestVisibilitySql({ mode: 'requester', person: { ...person, technovigilanceCompanyIds: [3] }, role: noRole });
    expect(q.values).toContain('technovigilance');
    expect(q.values).toContain('pharmacovigilance');
    expect(q.values).toContain(3);
    // A person without the technovigilance grant gets an always-false clause for those reports.
    const none = requestVisibilitySql({ mode: 'requester', person, role: noRole });
    expect(none.sql).toContain('1 = 0');
  });
});

describe('database without the pharmacovigilance module', () => {
  it('does not reference module_key when the column is missing', () => {
    const q = requestVisibilitySql({ mode: 'requester', person, role: { ...noRole, pharmacovigilanceModule: false } });
    expect(q.sql).not.toContain('module_key');
  });
});
