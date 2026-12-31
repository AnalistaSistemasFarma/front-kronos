import { beforeEach, describe, expect, it, vi } from 'vitest';

// Task, form field, flow note and ticket note routes: the recorded person is the signed-in one.
const m = vi.hoisted(() => ({
  authorizeTask: vi.fn(),
  authorizeRequest: vi.fn(),
  user: vi.fn(),
  flowEditor: vi.fn(),
  canViewCase: vi.fn(),
  query: vi.fn(),
  closeRequest: vi.fn(),
  inputs: [] as [string, unknown][],
}));
const db = vi.hoisted(() => {
  class Request {
    input(name: string, _type: unknown, value: unknown) {
      m.inputs.push([name, value]);
      return this;
    }
    query(text: string) {
      return m.query(text);
    }
  }
  class Transaction {
    begin = async () => undefined;
    commit = async () => undefined;
    rollback = async () => undefined;
  }
  const pool = { request: () => new Request() };
  return {
    Int: 'INT', Text: 'TEXT', DateTime: 'DATETIME', Bit: 'BIT', MAX: -1, NVarChar: () => 'NVARCHAR',
    Request, Transaction, pool, connect: async () => pool,
  };
});

vi.mock('mssql', () => ({ default: db }));
vi.mock('../../../../dbconfig.js', () => ({ default: {} }));
vi.mock('../../../../lib/mssqlPool', () => ({ sql: db, withMssqlPool: (fn: (p: unknown) => unknown) => fn(db.pool) }));
vi.mock('../../../../lib/requests-general/requestActor', () => ({
  authorizeTaskUpdate: m.authorizeTask,
  authorizeRequestAction: m.authorizeRequest,
}));
vi.mock('../../../../lib/chat/http', () => ({ resolveSessionUser: m.user }));
vi.mock('../../../../lib/workflow/flowAccess', () => ({ requireFlowEditor: m.flowEditor }));
vi.mock('../../../../lib/help-desk/access', () => ({ canViewHelpDeskCase: m.canViewCase }));
vi.mock('../../../../lib/brand/config', () => ({ brandName: () => 'SynerLink', brandText: (text: string) => text }));
vi.mock('next-auth', () => ({ getServerSession: vi.fn() }));
vi.mock('../../auth/[...nextauth]/route', () => ({ authOptions: {} }));
vi.mock('../../../../lib/notificationEvents.js', () => ({
  fireAndForgetNotification: vi.fn(),
  isActivityResolvedStatus: () => false,
  notifyActivityResolved: vi.fn(),
  notifyActivityAssigned: vi.fn(),
}));
vi.mock('../../../../lib/sapsend/authorizationStatus.js', () => ({ syncAuthorizationToSapsend: vi.fn() }));
vi.mock('../../../../lib/purchases/authorization', () => ({ onAuthorizationDecision: vi.fn() }));
vi.mock('../../../../lib/workflow-sap/engine', () => ({ runSapExecutors: vi.fn() }));
vi.mock('../../../../lib/workflow-sap/afterDecision', () => ({ runAfterSettled: vi.fn() }));
vi.mock('../../../../lib/workflow-sap/executionLog', () => ({ finishStep: vi.fn(), startStep: vi.fn() }));
vi.mock('../../../../lib/sales/flow', () => ({ onSalesAuthorizationDecision: vi.fn(), salesApprovalTrmBlock: async () => null }));
vi.mock('../../../../lib/workflow/advanceSequentialTask.js', () => ({ advanceSequentialTask: vi.fn() }));
vi.mock('../../../../lib/workflow/closeRequestGeneral.js', () => ({ closeRequestGeneral: m.closeRequest }));
vi.mock('../../../../lib/workflow/fireConditionalTasks.js', () => ({ fireConditionalTasksForRequest: vi.fn() }));
vi.mock('../../../../lib/workflow/rerouteConditionalTasks', () => ({ rerouteConditionalTasks: async () => [] }));
vi.mock('../../../../lib/requests-general/returnedTasks.js', () => ({ closeOpenTasksOnReturn: vi.fn(), openSlaPause: vi.fn() }));
vi.mock('../../../../lib/orion/internalTasks', () => ({ orionInternalTaskSql: () => '1 = 0' }));

import { POST as taskPOST } from '../update-activities/route';
import { ASKS_CELEBRATION } from '../../../../lib/ui/celebration';
import { POST as fieldsPOST } from '../update-form-values/route';
import { POST as flowNotePOST } from '../notes-workflow/route';
import { POST as caseNotePOST } from '../../help-desk/notes/route';

const post = (body: unknown, headers: Record<string, string> = {}) =>
  new Request('http://x/api', { method: 'POST', headers, body: JSON.stringify(body) });
const written = (name: string) => m.inputs.filter(([n]) => n === name).map(([, v]) => v);
let taskRow: Record<string, unknown>;

beforeEach(() => {
  vi.clearAllMocks();
  m.inputs.length = 0;
  taskRow = { id_status: 1, id_request_general: 5, id_task: 3, id_assigned: 'u1', is_authorization: false, closes_request: true, task: 'Review' };
  m.authorizeTask.mockResolvedValue({ ok: true, userId: 'u1' });
  m.authorizeRequest.mockResolvedValue({ ok: true, userId: 'u1' });
  m.user.mockResolvedValue({ id: 'u1', email: 'ana@example.com' });
  m.flowEditor.mockResolvedValue({ email: 'ana@example.com', flags: null });
  m.canViewCase.mockResolvedValue(true);
  m.closeRequest.mockResolvedValue(true);
  m.query.mockImplementation(async (text: string) => ({
    recordset: /INSERT INTO notes/.test(text)
      ? [{ id_note: 7 }]
      : /COUNT\(\*\) AS n/.test(text)
        ? [{ n: 0 }]
        : /trg\.id_task, trg\.resolution/.test(text)
          ? [taskRow]
          : [],
  }));
});

describe('POST update-activities', () => {
  it('records the session person, also when the task closes the request', async () => {
    const res = await taskPOST(post({ id: 8, id_status: 2, id_assigned: 'other', resolution: 'ok' }));
    expect(res.status).toBe(200);
    expect(written('id_executor_final')).toEqual(['u1']);
    expect(m.closeRequest).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ closedByUserId: 'u1' }));
  });

  it('returns the refusal and writes nothing', async () => {
    m.authorizeTask.mockResolvedValue({ ok: false, status: 403, error: 'No tiene permiso' });
    expect((await taskPOST(post({ id: 8, id_status: 2 }))).status).toBe(403);
    expect(m.query).not.toHaveBeenCalled();
  });

  it('keeps the answers of an assigned authorization', async () => {
    Object.assign(taskRow, { is_authorization: true, id_assigned: 'u2' });
    expect((await taskPOST(post({ id: 8, id_status: 2 }))).status).toBe(403);
    Object.assign(taskRow, { id_status: 2 });
    expect((await taskPOST(post({ id: 8, id_status: 2 }))).status).toBe(409);
    expect(written('id_executor_final')).toEqual([]);
  });
});

describe('POST update-activities: emojis', () => {
  it.each([
    ['a normal flow', [{ sgc_templates_only: false, has_signature: 0 }], 2, true],
    ['a flow of the SGC', [{ sgc_templates_only: true, has_signature: 0 }], 2, false],
    ['a flow with a signature', [{ sgc_templates_only: false, has_signature: 1 }], 2, false],
    ['an unknown mark', [{ sgc_templates_only: null, has_signature: 0 }], 2, false],
    ['no process', [], 2, false],
    ['a rejection', [{ sgc_templates_only: false, has_signature: 0 }], 3, false],
  ])('%s', async (_name, marks, status, expected) => {
    taskRow.id_process_category = 12;
    const base = m.query.getMockImplementation()!;
    m.query.mockImplementation(async (text: string) => (/sgc_templates_only/.test(text) ? { recordset: marks } : base(text)));
    const res = await taskPOST(post({ id: 8, id_status: status, resolution: 'ok' }, ASKS_CELEBRATION));
    expect(res.status).toBe(200);
    expect((await res.json()).celebrate).toBe(expected);
    if (status === 2) expect(written('id_process')).toEqual([12]);
  });

  it.each([
    ['a signature by its type', { type_authorization: 'FIRMA' }, ASKS_CELEBRATION],
    ['a signature by its name', { task: 'Autorizar firma' }, ASKS_CELEBRATION],
    ['a task about a signature', { task: 'Solicitud de Firma' }, ASKS_CELEBRATION],
    ['a signature by its mark', { resolution: '[orionAuth] [orionFile:f-2]' }, ASKS_CELEBRATION],
    ['a page that does not ask', {}, {}],
  ])('does not read the mark for %s', async (_name, row, headers) => {
    Object.assign(taskRow, { id_process_category: 12 }, row);
    const base = m.query.getMockImplementation()!;
    m.query.mockImplementation(async (text: string) => (/sgc_templates_only/.test(text) ? { recordset: [{ sgc_templates_only: false, has_signature: 0 }] } : base(text)));
    const res = await taskPOST(post({ id: 8, id_status: 2, resolution: 'ok' }, headers));
    expect(res.status).toBe(200);
    expect((await res.json()).celebrate).toBe(false);
    expect(m.query.mock.calls.some(([text]) => /sgc_templates_only/.test(text))).toBe(false);
  });
});

describe('POST update-form-values', () => {
  it('asks for the participant rule before reading the request', async () => {
    m.authorizeRequest.mockResolvedValue({ ok: false, status: 403, error: 'No tiene permiso' });
    const res = await fieldsPOST(post({ id_request: 5, values: [{ id_field: 1, value_text: 'a' }] }));
    expect(res.status).toBe(403);
    expect(m.authorizeRequest).toHaveBeenCalledWith(db.pool, { requestId: 5, action: { kind: 'fields' } });
    expect(m.query).not.toHaveBeenCalled();
  });
});

describe('POST notes-workflow', () => {
  it('records the session person when they can edit the flow', async () => {
    expect((await flowNotePOST(post({ id_process_category: 4, note: 'hi', created_by: 'other' }))).status).toBe(201);
    expect(written('created_by')).toEqual(['u1']);
  });

  it('returns the refusal of the flow and writes nothing', async () => {
    m.flowEditor.mockResolvedValue(new Response('{}', { status: 403 }));
    expect((await flowNotePOST(post({ id_process_category: 4, note: 'hi' }))).status).toBe(403);
    expect(m.query).not.toHaveBeenCalled();
  });
});

describe('POST help-desk notes', () => {
  it('records the session person when they can open the ticket', async () => {
    expect((await caseNotePOST(post({ id_case: 4, note: 'hi', created_by: 'other' }))).status).toBe(201);
    expect(m.canViewCase).toHaveBeenCalledWith('ana@example.com', 4);
    expect(written('created_by')).toEqual(['u1']);
  });

  it('answers 403 or 401 and writes nothing', async () => {
    m.canViewCase.mockResolvedValue(false);
    expect((await caseNotePOST(post({ id_case: 4, note: 'hi' }))).status).toBe(403);
    m.user.mockResolvedValue(null);
    expect((await caseNotePOST(post({ id_case: 4, note: 'hi' }))).status).toBe(401);
    expect(m.query).not.toHaveBeenCalled();
  });
});
