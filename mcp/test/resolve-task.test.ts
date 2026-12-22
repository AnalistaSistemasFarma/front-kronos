/**
 * kronos_resolve_task: lazy creation of the next sequential task must honor
 * option conditions (task_condition_option) and option assignees
 * (task_option_assignee), same as the app.
 *
 * Prisma is mocked (helpers.ts); no real DB needed.
 */
import { describe, it, expect, beforeEach } from 'vitest';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { registerTools } from '../src/tools/index.js';
import { setPrisma } from '../src/db.js';
import type { AuthScope } from '../src/auth.js';
import { createMockPrisma, connectClient, callJson, type MockPrisma, type CapturedRawQuery } from './helpers.js';

const noopAudit = { log: async () => {} };
const scope: AuthScope = { agent: 'laura', role: 'admin', allCompanies: true, companyIds: [] };

let mock: MockPrisma;

beforeEach(() => {
  mock = createMockPrisma();
  // @ts-expect-error partial mock compatible for tests
  setPrisma(mock);
});

function buildServer(): McpServer {
  const server = new McpServer({ name: 'test', version: '1.0.0' });
  registerTools(server, { scope, audit: noopAudit, maxPageSize: 200, defaultPageSize: 50 });
  return server;
}

const currentTask = {
  id: 900,
  id_request_general: 50,
  id_task: 10,
  id_status: 4,
  id_assigned: 'lexa',
  id_company: 8,
  id_process_category: 66,
  is_sequential: true,
  display_order: 10,
};

function resolver(optionRows: unknown[], templateRows: unknown[]) {
  return (q: CapturedRawQuery): unknown[] | undefined => {
    const t = q.text.replace(/\s+/g, ' ');
    if (/FROM task_request_general trg INNER JOIN requests_general rg/i.test(t) && /SELECT TOP 1 trg\.id/i.test(t)) {
      return [currentTask];
    }
    if (/SELECT TOP 1 prev\.id_status/i.test(t)) return [];
    if (/COUNT\(\*\) AS pend/i.test(t)) return [{ pend: 0 }];
    if (/SELECT ntpc\.id AS id_task/i.test(t)) return [{ id_task: 20 }];
    if (/FROM task_option_assignee toa/i.test(t)) return optionRows;
    if (/FROM user_task_request_general utrg/i.test(t)) return templateRows;
    return undefined;
  };
}

describe('kronos_resolve_task: conditional next task', () => {
  it('filters the next template by the options chosen in the request', async () => {
    mock.rawResolvers = [resolver([], [{ id_user: 'mc', email: 'mc@x.com' }])];
    const client = await connectClient(buildServer());
    const { isError } = await callJson(client, 'kronos_resolve_task', { taskId: 900, resolution: 'Reviewed' });
    expect(isError ?? false).toBe(false);

    const next = mock.capturedRaw.find((q) => /SELECT ntpc\.id AS id_task/i.test(q.text));
    expect(next).toBeDefined();
    const sqlText = next!.text.replace(/\s+/g, ' ');
    expect(sqlText).toMatch(/task_condition_option/i);
    expect(sqlText).toMatch(/request_form_value rfv ON rfv\.id_option = tco\.id_option/i);
  });

  it('uses the template assignees when there are no option assignees', async () => {
    mock.rawResolvers = [resolver([], [{ id_user: 'mc', email: 'mc@x.com' }])];
    const client = await connectClient(buildServer());
    const { data } = await callJson(client, 'kronos_resolve_task', { taskId: 900, resolution: 'Reviewed' });
    const r = data as { nextTasksCreated: { id_task: number; assignees: string[] }[] };
    expect(r.nextTasksCreated).toEqual([{ id_task: 20, assignees: ['mc'] }]);
  });

  it('option assignees replace the template assignees', async () => {
    mock.rawResolvers = [
      resolver([{ id_user: 'laura', email: 'laura@x.com' }], [{ id_user: 'mc', email: 'mc@x.com' }]),
    ];
    const client = await connectClient(buildServer());
    const { data } = await callJson(client, 'kronos_resolve_task', { taskId: 900, resolution: 'Reviewed' });
    const r = data as { nextTasksCreated: { id_task: number; assignees: string[] }[] };
    expect(r.nextTasksCreated).toEqual([{ id_task: 20, assignees: ['laura'] }]);

    const inserts = mock.capturedWrite.filter((q) => /INSERT INTO task_request_general/i.test(q.text));
    expect(inserts).toHaveLength(1);
    expect(inserts[0].values).toContain('laura');
    expect(mock.capturedRaw.some((q) => /FROM user_task_request_general utrg/i.test(q.text))).toBe(false);
  });
});

describe('kronos_resolve_task: agents enrolled in the automatic dispatch', () => {
  const agentScope: AuthScope = { ...scope, agentCode: 'laura' };
  async function resolveAs(guardRow: unknown | null, args: Record<string, unknown> = {}) {
    const base = resolver([], []);
    mock.rawResolvers = [
      (q: CapturedRawQuery) => (/agent_task_dispatch_agent/i.test(q.text) ? (guardRow ? [guardRow] : []) : base(q)),
      (q: CapturedRawQuery) => (/FROM \[user\] u WHERE u\.id/i.test(q.text) ? [{ ok: 1 }] : undefined),
    ];
    const server = new McpServer({ name: 'test', version: '1.0.0' });
    registerTools(server, { scope: agentScope, audit: noopAudit, maxPageSize: 200, defaultPageSize: 50 });
    const client = await connectClient(server);
    return client.callTool({ name: 'kronos_resolve_task', arguments: { taskId: 900, resolution: 'ok', ...args } });
  }
  const own = { id_user: 'lexa', id_assigned: 'lexa', human_only: 0 };

  it('closes its own task', async () => {
    expect((await resolveAs(own)).isError).toBeFalsy();
  });
  it('rejects approvals and signatures', async () => {
    expect((await resolveAs({ ...own, human_only: 1 })).isError).toBe(true);
  });
  it('rejects the task or the identity of another person', async () => {
    expect((await resolveAs({ ...own, id_assigned: 'maria' })).isError).toBe(true);
    expect((await resolveAs(own, { executorUserId: 'maria' })).isError).toBe(true);
  });
  it('changes nothing for an agent that is not enrolled', async () => {
    expect((await resolveAs(null, { executorUserId: 'maria' })).isError).toBeFalsy();
  });
});
