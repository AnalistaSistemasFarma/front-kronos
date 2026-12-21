/**
 * kronos_list_request_tasks: optional filters by process, assignee and open tasks,
 * so an agent can list only its own pending tasks of one flow.
 *
 * Prisma is mocked (helpers.ts); no real DB needed.
 */
import { describe, it, expect, beforeEach } from 'vitest';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { registerTools } from '../src/tools/index.js';
import { setPrisma } from '../src/db.js';
import type { AuthScope } from '../src/auth.js';
import { createMockPrisma, connectClient, callJson, type MockPrisma } from './helpers.js';

const noopAudit = { log: async () => {} };
const scope: AuthScope = { agent: 'laura', role: 'admin', allCompanies: true, companyIds: [] };

let mock: MockPrisma;

beforeEach(() => {
  mock = createMockPrisma();
  // @ts-expect-error partial mock compatible for tests
  setPrisma(mock);
});

async function listSql(args: Record<string, unknown>): Promise<{ text: string; values: unknown[] }> {
  const server = new McpServer({ name: 'test', version: '1.0.0' });
  registerTools(server, { scope, audit: noopAudit, maxPageSize: 200, defaultPageSize: 50 });
  const client = await connectClient(server);
  const { isError } = await callJson(client, 'kronos_list_request_tasks', args);
  expect(isError ?? false).toBe(false);
  const q = mock.capturedRaw.find((x) => /FROM task_request_general trg/i.test(x.text));
  expect(q).toBeDefined();
  return { text: q!.text.replace(/\s+/g, ' '), values: q!.values };
}

describe('kronos_list_request_tasks filters', () => {
  it('adds no extra filters by default', async () => {
    const { text } = await listSql({});
    expect(text).not.toMatch(/trg\.id_assigned =/);
    expect(text).not.toMatch(/NOT IN \(2, 3\)/);
    expect(text).not.toMatch(/tpc\.id_process_category =/);
  });

  it('filters by assignee, process and open tasks as parameters', async () => {
    const { text, values } = await listSql({ assignedUserId: 'lexa', processCategoryId: 66, openOnly: true });
    expect(text).toMatch(/trg\.id_assigned =/);
    expect(text).toMatch(/tpc\.id_process_category =/);
    expect(text).toMatch(/trg\.id_status NOT IN \(2, 3\)/);
    expect(values).toContain('lexa');
    expect(values).toContain(66);
  });

  it('ignores a blank assignee', async () => {
    const { text } = await listSql({ assignedUserId: '   ' });
    expect(text).not.toMatch(/trg\.id_assigned =/);
  });
});
