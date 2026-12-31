import { beforeEach, describe, expect, it, vi } from 'vitest';

// Closing a request or a task: the emojis are decided after the commit and can never break the close.
const m = vi.hoisted(() => ({
  user: vi.fn(),
  query: vi.fn(),
  commit: vi.fn(),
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
    cancel() {}
  }
  class Transaction {
    begin = async () => undefined;
    commit = m.commit;
    rollback = async () => undefined;
  }
  const pool = { request: () => new Request() };
  return {
    Int: 'INT', Text: 'TEXT', DateTime: 'DATETIME', MAX: -1, NVarChar: () => 'NVARCHAR',
    Request, Transaction, pool, connect: async () => pool,
  };
});

vi.mock('mssql', () => ({ default: db }));
vi.mock('../../../../dbconfig.js', () => ({ default: {} }));
vi.mock('../../../../lib/mssqlPool', () => ({ sql: db, withMssqlPool: (fn: (p: unknown) => unknown) => fn(db.pool) }));
vi.mock('../../../../lib/chat/http', () => ({ resolveSessionUser: m.user }));
vi.mock('../../../../lib/notificationEvents.js', () => ({
  fireAndForgetNotification: vi.fn(),
  isActivityResolvedStatus: () => false,
  isRequestClosedStatus: (s: unknown) => [2, 3].includes(Number(s)),
  notifyActivityResolved: vi.fn(),
  notifyRequestClosed: vi.fn(),
}));
vi.mock('../../../../lib/sapsend/authorizationStatus.js', () => ({ syncAuthorizationToSapsend: vi.fn() }));
vi.mock('../../../../lib/purchases/authorization', () => ({ onAuthorizationDecision: vi.fn() }));
vi.mock('../../../../lib/workflow-sap/engine', () => ({ runSapExecutors: vi.fn() }));
vi.mock('../../../../lib/workflow-sap/afterDecision', () => ({ runAfterSettled: vi.fn() }));
vi.mock('../../../../lib/sales/flow', () => ({ onSalesAuthorizationDecision: vi.fn(), salesApprovalTrmBlock: async () => null }));
vi.mock('../../../../lib/workflow/advanceSequentialTask.js', () => ({ advanceSequentialTask: vi.fn() }));
vi.mock('../../../../lib/workflow/closeRequestGeneral.js', () => ({ closeRequestGeneral: vi.fn() }));
vi.mock('../../../../lib/workflow/closeLinkedOriginTask.js', () => ({ closeLinkedOriginTask: vi.fn() }));
vi.mock('../../../../lib/requests-general/returnedTasks.js', () => ({
  closeOpenTasksOnReturn: vi.fn(),
  reopenTasksClosedOnReturn: vi.fn(),
  openSlaPause: vi.fn(),
  closeSlaPause: vi.fn(),
}));
vi.mock('../../../../lib/orion/internalTasks', () => ({ cancelOpenOrionInternalTasks: vi.fn(), orionInternalTaskSql: () => '1 = 0' }));

import { ASKS_CELEBRATION } from '../../../../lib/ui/celebration';
import { POST as taskPOST } from '../update-activities/route';
import { POST as requestPOST } from '../update-request/route';

const NORMAL = { sgc_templates_only: false, has_signature: 0 };
const post = (body: unknown, headers: Record<string, string>) =>
  new Request('http://x/api', { method: 'POST', headers, body: JSON.stringify(body) });
const isMark = (text: string) => /has_signature/.test(text);
const readsMark = () => m.query.mock.calls.some(([text]) => isMark(text));
let taskRow: Record<string, unknown>;
let previousProcess: number | null;
let marks: unknown[] | Error;

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, 'log').mockImplementation(() => undefined);
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  m.inputs.length = 0;
  m.user.mockResolvedValue({ id: 'u1' });
  marks = [NORMAL];
  previousProcess = 40;
  taskRow = { id_status: 1, id_request_general: 5, id_task: 3, id_assigned: 'u1', id_process_category: 12, is_authorization: false, task: 'Review' };
  m.query.mockImplementation(async (text: string) => {
    if (isMark(text)) {
      expect(m.commit).toHaveBeenCalledTimes(1);
      if (marks instanceof Error) throw marks;
      return { recordset: marks };
    }
    if (/trg\.id_task, trg\.resolution/.test(text)) return { recordset: [taskRow] };
    if (/rg\.subject_request, rg\.id_requester/.test(text)) {
      return { recordset: [{ status_req: 1, ...(/previous_process/.test(text) ? { previous_process: previousProcess } : {}) }] };
    }
    return { recordset: [] };
  });
});

const closeTask = async (row = {}, { status = 2, asks = true } = {}) => {
  Object.assign(taskRow, row);
  const res = await taskPOST(post({ id: 8, id_status: status, id_assigned: 'u1', resolution: 'ok' }, asks ? ASKS_CELEBRATION : {}));
  expect(res.status).toBe(200);
  expect(m.commit).toHaveBeenCalledTimes(1);
  return (await res.json()).celebrate;
};
const closeRequest = async ({ status = 2, asks = true, process = 12 as number | null } = {}) => {
  const res = await requestPOST(post({ id: 5, status, id_technical: 'u1', process_category: process, resolucion: 'ok' }, asks ? ASKS_CELEBRATION : {}));
  expect(res.status).toBe(200);
  expect(m.commit).toHaveBeenCalledTimes(1);
  return (await res.json()).celebrate;
};

describe('closing a task', () => {
  it('celebrates a normal flow, also an authorization', async () => {
    expect(await closeTask()).toBe(true);
    m.commit.mockClear();
    expect(await closeTask({ is_authorization: true })).toBe(true);
  });

  it.each([
    ['the SGC', [{ ...NORMAL, sgc_templates_only: true }]],
    ['a process with a signature', [{ ...NORMAL, has_signature: 1 }]],
    ['no process', []],
    ['a failed read', new Error('timeout')],
  ])('is saved and not celebrated for %s', async (_name, found) => {
    marks = found;
    expect(await closeTask()).toBe(false);
  });

  it.each([
    ['a signature by its type', { type_authorization: 'FIRMA' }, {}],
    ['a signature by its name', { task: 'Solicitud de Firma' }, {}],
    ['a signature by its marker', { resolution: '[orionAuth] [orionFile:f-2]' }, {}],
    ['a rejection', {}, { status: 3 }],
    ['a page that does not ask', {}, { asks: false }],
  ])('does not even read the mark for %s', async (_name, row, options) => {
    expect(await closeTask(row, options)).toBe(false);
    expect(readsMark()).toBe(false);
  });
});

describe('closing a request', () => {
  it('reads after the commit, with the process that the request had before', async () => {
    expect(await closeRequest()).toBe(true);
    expect(m.inputs).toContainEqual(['id_process', 40]);
  });

  it('works when the call does not change the process', async () => {
    expect(await closeRequest({ process: null })).toBe(true);
    expect(m.query.mock.calls.some(([text]) => /previous_process/.test(text))).toBe(false);
  });

  it.each([
    ['the SGC', [NORMAL, { ...NORMAL, sgc_templates_only: true }]],
    ['a process with a signature', [NORMAL, { ...NORMAL, has_signature: 1 }]],
    ['a failed read', new Error("Invalid column name 'sgc_templates_only'")],
  ])('is saved and not celebrated for %s', async (_name, found) => {
    marks = found;
    expect(await closeRequest()).toBe(false);
  });

  it('does not read for a cancellation, a page that does not ask, or an unknown original process', async () => {
    expect(await closeRequest({ status: 3 })).toBe(false);
    m.commit.mockClear();
    expect(await closeRequest({ asks: false })).toBe(false);
    expect(m.query.mock.calls.some(([text]) => /previous_process/.test(text))).toBe(false);
    m.commit.mockClear();
    previousProcess = null;
    expect(await closeRequest()).toBe(false);
    expect(readsMark()).toBe(false);
  });
});
