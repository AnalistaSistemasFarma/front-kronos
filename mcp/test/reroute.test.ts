/**
 * Live rerouting and edit scope of kronos_set_request_fields (src/reroute.ts).
 * The planReroute cases are the same as in lib/workflow/__tests__/rerouteConditionalTasks.test.ts.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { registerTools } from '../src/tools/index.js';
import { setPrisma } from '../src/db.js';
import type { AuthScope } from '../src/auth.js';
import { planReroute } from '../src/reroute.js';
import { callJson, connectClient, createMockPrisma, type MockPrisma } from './helpers.js';

// GSS contracts pilot: step 20 = review, step 40 = drafting; amount field 50 (1 low, 2 high).
const templates = [
  { id_task: 10, display_order: 10 },
  { id_task: 20, display_order: 20 },
  { id_task: 21, display_order: 20 },
  { id_task: 30, display_order: 30 },
  { id_task: 40, display_order: 40 },
  { id_task: 41, display_order: 40 },
];
const conditions = [
  { id_task: 20, id_option: 1, id_form_field: 50 },
  { id_task: 21, id_option: 2, id_form_field: 50 },
  { id_task: 40, id_option: 1, id_form_field: 50 },
  { id_task: 41, id_option: 2, id_form_field: 50 },
];
const plan = (option: number, instances: { id: number; id_task: number; id_status: number }[], changedFields = [50]) =>
  planReroute({ templates, conditions, selectedOptions: [option], changedFields, instances });

describe('planReroute', () => {
  it('moves the open review to the twin of the same step', () => {
    expect(plan(2, [{ id: 100, id_task: 20, id_status: 4 }])).toEqual([{ fromTask: 20, toTask: 21, instanceIds: [100] }]);
    expect(plan(1, [{ id: 100, id_task: 21, id_status: 4 }])).toEqual([{ fromTask: 21, toTask: 20, instanceIds: [100] }]);
  });

  it('does nothing when the condition is still met or the open task has no condition', () => {
    expect(plan(1, [{ id: 100, id_task: 20, id_status: 4 }])).toEqual([]);
    expect(plan(2, [{ id: 100, id_task: 10, id_status: 4 }])).toEqual([]);
  });

  it('never touches closed tasks', () => {
    expect(plan(2, [{ id: 100, id_task: 20, id_status: 2 }, { id: 101, id_task: 30, id_status: 4 }])).toEqual([]);
  });

  it('keeps the open task when the twin was already approved', () => {
    expect(plan(1, [{ id: 100, id_task: 20, id_status: 2 }, { id: 101, id_task: 21, id_status: 4 }])).toEqual([]);
  });

  it('ignores changes in fields that do not route the task', () => {
    expect(plan(2, [{ id: 100, id_task: 20, id_status: 4 }], [99])).toEqual([]);
  });

  it('does nothing without a twin for the new value', () => {
    expect(plan(3, [{ id: 100, id_task: 20, id_status: 4 }])).toEqual([]);
  });
});

describe('kronos_set_request_fields with a reviewer field', () => {
  let mock: MockPrisma;
  const agentScope: AuthScope = { agent: 'laura', role: 'admin', allCompanies: true, companyIds: [], agentCode: 'laura' };

  beforeEach(() => {
    mock = createMockPrisma();
    // @ts-expect-error partial mock compatible for tests
    setPrisma(mock);
    mock.rawResolvers = [
      (q) => {
        const t = q.text.replace(/\s+/g, ' ');
        if (/SELECT TOP 1 pcrg\.id_process_category, rg\.status_req/.test(t)) return [{ id_process_category: 66, status_req: 1 }];
        if (/FROM process_form_field WHERE/.test(t)) return [{ id: 50, field_type: 'select', editable: 1, edit_scope: 'reviewer' }];
        if (/SELECT id_form_field FROM request_form_value/.test(t)) return [{ id_form_field: 50 }];
        if (/FROM process_form_field_option WHERE id =/.test(t)) return [{ ok: 1 }];
        if (/AS id_task, tpc\.task/.test(t)) return templates.map((x) => ({ ...x, task: 'Review', is_authorization: true }));
        if (/SELECT tco\.id_task/.test(t)) return conditions;
        if (/WITH \(UPDLOCK\)/.test(t)) return [{ id: 100, id_task: 21, id_status: 4, assigned_name: 'Laura' }];
        if (/SELECT id_option FROM request_form_value/.test(t)) return [{ id_option: 1 }];
        if (/FROM user_task_request_general utrg/.test(t)) return [{ id_user: 'mc' }];
        if (/UPDATE task_request_general/.test(t)) return [{ id: 100 }];
        if (/SELECT TOP 1 name, email FROM \[user\]/.test(t)) return [{ name: 'Maria', email: 'maria@x.co' }];
        return undefined;
      },
    ];
  });

  const run = async (scope: AuthScope) => {
    const server = new McpServer({ name: 'test', version: '1.0.0' });
    registerTools(server, { scope, audit: { log: async () => {} }, maxPageSize: 200, defaultPageSize: 50 });
    return callJson(await connectClient(server), 'kronos_set_request_fields', { requestId: 9, values: [{ id_field: 50, id_option: 1 }] });
  };

  it('an agent changes the field and the open task moves with notification and history', async () => {
    const { data, isError } = await run(agentScope);
    expect(isError ?? false).toBe(false);
    expect((data as { rerouted: unknown }).rerouted).toEqual([{ id_task_request: 100, task: 'Review', from: 'Laura', to: 'Maria' }]);
    const move = mock.capturedRaw.find((q) => /UPDATE task_request_general/.test(q.text));
    expect(move?.values).toEqual([20, 'mc', 100]);
    expect(mock.capturedWrite.some((q) => /INSERT INTO notifications/.test(q.text))).toBe(true);
    expect(mock.capturedWrite.some((q) => /INSERT INTO dbo\.workflow_execution_log/.test(q.text))).toBe(true);
  });

  it('a key that is not of an agent cannot change it', async () => {
    const { data, isError } = await run({ ...agentScope, agentCode: undefined });
    expect(isError).toBe(true);
    expect(String(data)).toMatch(/solo lo puede cambiar un agente/);
    expect(mock.capturedWrite.some((q) => /UPDATE request_form_value/.test(q.text))).toBe(false);
  });
});
