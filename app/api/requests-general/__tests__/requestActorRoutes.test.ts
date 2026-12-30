import { beforeEach, describe, expect, it, vi } from 'vitest';

// Close/return and note routes: the recorded person is the one resolved by the shared helper.
const m = vi.hoisted(() => ({
  authorize: vi.fn(),
  query: vi.fn(),
  inputs: [] as [string, unknown][],
  commit: vi.fn(),
  closeLinked: vi.fn(),
}));

vi.mock('../../../../lib/requests-general/requestActor', () => ({ authorizeRequestAction: m.authorize }));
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
    commit = m.commit;
    rollback = async () => undefined;
  }
  return { Int: 'INT', Text: 'TEXT', NVarChar: () => 'NVARCHAR', Request, Transaction };
});
vi.mock('mssql', () => ({ default: db }));
vi.mock('../../../../lib/mssqlPool', () => ({
  sql: db,
  withMssqlPool: (fn: (pool: unknown) => unknown) => fn({ request: () => new db.Request() }),
}));
vi.mock('../../../../lib/notificationEvents.js', () => ({
  fireAndForgetNotification: vi.fn(),
  isRequestClosedStatus: (s: unknown) => [2, 3].includes(Number(s)),
  notifyRequestClosed: vi.fn(),
}));
vi.mock('../../../../lib/workflow/closeLinkedOriginTask.js', () => ({ closeLinkedOriginTask: m.closeLinked }));
vi.mock('../../../../lib/orion/internalTasks', () => ({
  cancelOpenOrionInternalTasks: vi.fn(),
  orionInternalTaskSql: () => '1 = 0',
}));
vi.mock('../../../../lib/requests-general/returnedTasks.js', () => ({
  closeOpenTasksOnReturn: vi.fn(),
  reopenTasksClosedOnReturn: vi.fn(),
  openSlaPause: vi.fn(),
  closeSlaPause: vi.fn(),
}));
vi.mock('../../../../lib/brand/config', () => ({ brandName: () => 'SynerLink' }));

import { POST as updatePOST } from '../update-request/route';
import { POST as notesPOST } from '../notes/route';
import { closeRequestGeneral } from '../../../../lib/workflow/closeRequestGeneral.js';

const post = (body: unknown) => new Request('http://x/api', { method: 'POST', body: JSON.stringify(body) });
const written = (name: string) => m.inputs.filter(([n]) => n === name).map(([, v]) => v);

beforeEach(() => {
  vi.clearAllMocks();
  m.inputs.length = 0;
  m.authorize.mockResolvedValue({ ok: true, userId: 'session-user' });
  m.query.mockImplementation(async (text: string) => ({
    recordset: /INSERT INTO notes/.test(text)
      ? [{ id_note: 77 }]
      : /subject_request, (rg\.)?id_requester/.test(text)
        ? [{ status_req: 1, subject_request: 's', id_requester: 'r', id_origin_task: 9 }]
        : [],
  }));
});

describe('POST update-request', () => {
  it('records the session person as executor, also on the linked origin task', async () => {
    const res = await updatePOST(post({ id: 5, status: 2, id_technical: 'other', resolucion: 'ok' }));
    expect(res.status).toBe(200);
    expect(written('id_executor_final')).toEqual(['session-user']);
    expect(m.closeLinked).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ closedByUserId: 'session-user' }));
  });

  it('does not need the person id in the body', async () => {
    expect((await updatePOST(post({ id: 5, status: 2 }))).status).toBe(200);
  });

  it('returns the refusal and writes nothing', async () => {
    m.authorize.mockResolvedValue({ ok: false, status: 403, error: 'No tiene permiso' });
    const res = await updatePOST(post({ id: 5, status: 2, id_technical: 'other' }));
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ error: 'No tiene permiso' });
    expect(m.query).not.toHaveBeenCalled();
  });
});

describe('POST update-request: emojis', () => {
  const closing = async (marks: unknown[] | Error, status = 2) => {
    const base = m.query.getMockImplementation()!;
    m.query.mockImplementation(async (text: string) => {
      if (!/sgc_templates_only/.test(text)) return base(text);
      if (marks instanceof Error) throw marks;
      return { recordset: marks };
    });
    const res = await updatePOST(post({ id: 5, status, process_category: 12, resolucion: 'ok' }));
    expect(res.status).toBe(200);
    return (await res.json()).celebrate;
  };

  it('says yes for a normal request and no for one of the SGC', async () => {
    expect(await closing([{ sgc_templates_only: false }])).toBe(true);
    expect(written('id_process')).toEqual([12]);
    expect(await closing([{ sgc_templates_only: false }, { sgc_templates_only: true }])).toBe(false);
  });

  it('says no when the mark is unknown, and the close is saved', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    for (const marks of [[], [{ sgc_templates_only: null }], new Error("Invalid column name 'sgc_templates_only'")]) {
      m.commit.mockClear();
      expect(await closing(marks)).toBe(false);
      expect(m.commit).toHaveBeenCalledTimes(1);
    }
  });

  it('does not ask when the request is cancelled or returned', async () => {
    for (const status of [3, 7]) expect(await closing([{ sgc_templates_only: false }], status)).toBe(false);
    expect(m.query.mock.calls.some(([text]) => /sgc_templates_only/.test(text))).toBe(false);
  });
});

describe('POST notes', () => {
  it('records the session person as author', async () => {
    const res = await notesPOST(post({ id_request: 5, note: ' hi ', created_by: 'other' }));
    expect(res.status).toBe(201);
    expect(written('created_by')).toEqual(['session-user']);
  });

  it('returns the refusal and writes nothing', async () => {
    m.authorize.mockResolvedValue({ ok: false, status: 401, error: 'No autorizado' });
    expect((await notesPOST(post({ id_request: 5, note: 'hi' }))).status).toBe(401);
    expect(m.query).not.toHaveBeenCalled();
  });
});

describe('server callers', () => {
  it('close a request for the person of the finished task, without a browser session', async () => {
    const closed = await closeRequestGeneral({}, { requestId: 5, closedByUserId: 'task-person', resolution: 'done' });
    expect(closed).toBe(true);
    expect(written('id_executor_final')).toEqual(['task-person']);
    expect(written('created_by')).toEqual(['task-person']);
    expect(m.authorize).not.toHaveBeenCalled();
  });
});
