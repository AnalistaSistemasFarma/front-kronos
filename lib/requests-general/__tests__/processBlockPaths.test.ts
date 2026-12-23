import { beforeEach, describe, expect, it, vi } from 'vitest';

/** Every creation path against a fake database: who is refused, who goes on, and that a refusal writes nothing. */

const h = vi.hoisted(() => ({
  session: { user: { id: 'u1', email: 'ana@gsslatam.com' } } as unknown,
  admin: false,
  blocked: [] as number[],
  fail: false,
  queries: [] as { text: string; params: Record<string, unknown> }[],
  begun: 0,
}));

vi.mock('mssql', () => {
  const type = () => 'type';
  class Request {
    params: Record<string, unknown> = {};
    input(name: string, a: unknown, b?: unknown) {
      this.params[name] = b === undefined ? a : b;
      return this;
    }
    async query(text: string) {
      h.queries.push({ text, params: this.params });
      if (/FROM dbo\.process_block/.test(text)) {
        if (h.fail) throw new Error("Invalid object name 'dbo.process_block'");
        const id = this.params.id as number | null;
        const rows = h.blocked.filter((x) => id === null || x === id);
        return { recordset: rows.map((x) => ({ id_process_category: x, reason: 'Cierre de fin de año', ends_at: '2027-01-12T05:00:00.000Z' })), rowsAffected: [rows.length] };
      }
      if (/INSERT INTO requests_general/.test(text)) return { recordset: [{ id: 900 }], rowsAffected: [1] };
      return { recordset: [], rowsAffected: [0] };
    }
  }
  class Transaction {
    async begin() {
      h.begun++;
    }
    async commit() {}
    async rollback() {}
  }
  const pool = { connected: true, request: () => new Request() };
  const mssql = { connect: async () => pool, Request, Transaction, Int: 'int', NVarChar: type, VarChar: type, Bit: 'bit', MAX: 0, TinyInt: 'tinyint', DateTime: 'dt', Date: 'd', Decimal: type, ConnectionPool: class { connected = true; async connect() { return pool; } } };
  return { default: mssql, ...mssql };
});
vi.mock('../../../dbconfig.js', () => ({ default: {} }));
vi.mock('next-auth', () => ({ getServerSession: async () => h.session, default: () => null }));
vi.mock('../../../app/api/auth/[...nextauth]/route', () => ({ authOptions: {} }));
vi.mock('../../access-control', () => ({ checkAdminPrivileges: async () => h.admin }));
vi.mock('../../notificationEvents.js', () => ({ fireAndForgetNotification: () => undefined, notifyNewRequest: async () => undefined, resolveEmailByUserId: async () => null }));
vi.mock('../../sapsend/treasury.js', () => ({ syncRequestToSapsend: async () => undefined }));
vi.mock('../../workflow/optionRules', () => ({ rulesFor: async () => ({ prefix: null, sla: null }), optionAssigneesByTask: async () => new Map(), nextConsecutive: async () => null }));
vi.mock('../../workflow-sap/engine', () => ({ runSapExecutors: async () => undefined }));
vi.mock('../../workflow-sap/executionLog', () => ({ withStep: async (_: unknown, f: () => unknown) => f() }));

import { createGeneralRequest } from '../createGeneralRequest.js';
import { activeProcessBlocks } from '../processBlockQuery';
import { POST as createRoute } from '../../../app/api/requests-general/create-request/route.js';
import { DELETE, GET, POST } from '../../../app/api/requests-general/process-block/route';
import { createDraftOfferRequest, startOfferFlow } from '../../sales/offerFlow';
import { JOB_HANDLERS } from '../../scheduler/handlers.js';

const base = { company: 1, subject: 'Pago', descripcion: 'Pago de prueba', process: 10, createdby: 'u1', url: null, formValues: [] } as never;
const post = (body: unknown) => new Request('http://x/api', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
const inserted = () => h.queries.some((q) => /INSERT INTO requests_general/.test(q.text));

beforeEach(() => {
  Object.assign(h, { session: { user: { id: 'u1', email: 'ana@gsslatam.com' } }, admin: false, blocked: [], fail: false, queries: [], begun: 0 });
});

describe('createGeneralRequest', () => {
  it('refuses a blocked process before opening the transaction', async () => {
    h.blocked = [10];
    await expect(createGeneralRequest(base)).rejects.toMatchObject({ code: 'PROCESS_BLOCKED', status: 409 });
    expect(h.begun).toBe(0);
    expect(inserted()).toBe(false);
  });
  it('other processes and expired or future blocks create as always (the query only returns blocks in force)', async () => {
    h.blocked = [250];
    await expect(createGeneralRequest(base)).resolves.toMatchObject({ id_request: 900 });
    const sql = h.queries.find((q) => /process_block/.test(q.text))!.text;
    expect(sql).toMatch(/starts_at <= SYSUTCDATETIME\(\) AND ends_at > SYSUTCDATETIME\(\)/);
    expect(sql).toMatch(/cancelled_at IS NULL/);
  });
  it('creates normally when the table is missing or the read fails', async () => {
    h.fail = true;
    vi.spyOn(console, 'error').mockImplementationOnce(() => undefined);
    await expect(createGeneralRequest(base)).resolves.toMatchObject({ id_request: 900 });
    expect((await activeProcessBlocks({ request: () => ({ input: () => ({ query: async () => ({}) }) }) } as never)).size).toBe(0);
  });
});

describe('creation paths', () => {
  const body = { company: 1, subject: 'Pago', descripcion: 'Pago de prueba', process: 10, createdby: 'u1' };
  it('request form: 409 with the sentence for the person', async () => {
    h.blocked = [10];
    const res = await createRoute(post(body));
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ code: 'PROCESS_BLOCKED', error: 'Este módulo está bloqueado por: Cierre de fin de año. Estará disponible el 12 de enero de 2027.' });
    expect(inserted()).toBe(false);
  });
  it('request form: 201 in a process without block', async () => {
    expect((await createRoute(post(body))).status).toBe(201);
  });
  it('sales offer: the draft is saved, sending it is refused', async () => {
    h.blocked = [10];
    await expect(createGeneralRequest({ ...(base as object), allowBlocked: true } as never)).resolves.toMatchObject({ id_request: 900 });
    await expect(createDraftOfferRequest(1, 'u1', { DocEntry: 5 })).resolves.toBeNull(); // no offer flow configured in the fake
    const sent = await startOfferFlow({ companyId: 1, userId: 'u1', draft: { DocEntry: 5 }, existingRequestId: 77, processId: 10 });
    expect(sent).toMatchObject({ ok: false, status: 409 });
    expect(h.queries.some((q) => /UPDATE requests_general|sales_authorization \(/.test(q.text))).toBe(false);
  });
  it('sales offer already checked before writing in SAP is not refused halfway', async () => {
    h.blocked = [10];
    expect(await startOfferFlow({ companyId: 1, userId: 'u1', draft: { DocEntry: 5 }, processId: 10, blockChecked: true })).toMatchObject({ ok: true });
  });
  it('scheduled jobs are not stopped', async () => {
    h.blocked = [10];
    await expect(JOB_HANDLERS.create_general_request({ company: 1, process: 10, subject: 'Mensual', descripcion: 'Tarea mensual', created_by: 'u1' })).resolves.toMatchObject({ ref: '900' });
  });
});

describe('administration API', () => {
  const valid = { processIds: [10], reason: 'Cierre', endsAt: '2099-01-12T00:00' };
  it('requires a session', async () => {
    h.session = null;
    expect((await POST(post(valid))).status).toBe(401);
    expect((await DELETE(post(valid))).status).toBe(401);
    expect((await GET(new Request('http://x/api?id=10'))).status).toBe(401);
  });
  it('only administrators block or unblock', async () => {
    expect((await POST(post(valid))).status).toBe(403);
    expect((await DELETE(post(valid))).status).toBe(403);
    expect(h.queries).toHaveLength(0);
  });
  it('validates before touching the database', async () => {
    h.admin = true;
    expect((await POST(post({ ...valid, reason: '' }))).status).toBe(400);
    expect((await DELETE(post({ processIds: [] }))).status).toBe(400);
    expect(h.queries).toHaveLength(0);
  });
  it('says so when the table is not installed', async () => {
    h.admin = true;
    expect((await POST(post(valid))).status).toBe(503);
  });
});
