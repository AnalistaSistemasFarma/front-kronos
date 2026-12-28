import mssql from 'mssql';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { REQUEST_SCHEMA, REQUEST_SEED } from './requestSchema';

/**
 * Payments board against a real SQL Server (temporary database, dropped at the end). It runs the same three
 * calls as the screen: save the payment task, close the request and write the note. SAPSEND, SAP, push and
 * e-mail are mocked; any other network call fails the test.
 */
const url = process.env.SGC_IT_DATABASE_URL;

const m = vi.hoisted(() => {
  const part = (key: string) => new RegExp(`${key}=([^;]+)`).exec(process.env.SGC_IT_DATABASE_URL ?? '')?.[1] ?? '';
  const config = {
    server: 'localhost',
    port: Number(/:(\d+);/.exec(process.env.SGC_IT_DATABASE_URL ?? '')?.[1] ?? 1433),
    user: part('user'),
    password: part('password'),
    database: `board_it_${Date.now().toString(36)}`,
    options: { encrypt: true, trustServerCertificate: true },
  };
  return { config, session: { id: '', email: '' }, sapsend: vi.fn(), background: [] as Promise<unknown>[] };
});

vi.mock('../../../dbconfig', () => ({ default: m.config }));
vi.mock('../../../lib/prisma', () => ({ prisma: {} }));
vi.mock('../../../lib/chat/http', () => ({ resolveSessionUser: async () => (m.session.id ? { ...m.session } : null) }));
vi.mock('../../../lib/sapsend/callMetrics.js', () => ({ sapsendFetch: m.sapsend }));
vi.mock('../../../lib/notifications.js', () => ({ createAndSendNotifications: async () => undefined }));
vi.mock('../../../lib/notificationEvents.js', () => ({
  fireAndForgetNotification: (p: Promise<unknown>) => m.background.push(Promise.resolve(p)),
  isRequestClosedStatus: (s: unknown) => [2, 3].includes(Number(s)),
  isActivityResolvedStatus: (s: unknown) => Number(s) === 2,
  notifyRequestClosed: async () => undefined,
  notifyActivityResolved: async () => undefined,
  notifyActivityAssigned: async () => undefined,
  resolveEmailByUserId: async () => null,
  buildAppUrl: (path: string) => path,
}));
vi.mock('../../../lib/purchases/authorization', () => ({ onAuthorizationDecision: async () => undefined }));
vi.mock('../../../lib/sales/flow', () => ({ onSalesAuthorizationDecision: async () => undefined, salesApprovalTrmBlock: async () => null }));
vi.mock('../../../lib/workflow-sap/engine', () => ({ runSapExecutors: async () => undefined }));

import { POST as taskPOST } from '../../../app/api/requests-general/update-activities/route';
import { POST as closePOST } from '../../../app/api/requests-general/update-request/route';
import { POST as notePOST } from '../../../app/api/requests-general/notes/route';
import { getPool } from '../../../lib/mssqlPool';

const PAYMENT_TASK = 20;
const AUTHORIZATION_TASK = 10;
const ANOTHER_TASK = 30;

const post = (body: unknown) => new Request('http://localhost/api', { method: 'POST', body: JSON.stringify(body) });
const signIn = (id: string) => Object.assign(m.session, { id, email: `${id.slice(2)}@example.com` });
/** Work the routes leave in the background (SAPSEND, SAP, notifications). */
const settle = async () => {
  while (m.background.length) await Promise.allSettled(m.background.splice(0));
};

describe.skipIf(!url)('Payments board · SQL Server integration', () => {
  let admin: mssql.ConnectionPool;
  let db: mssql.ConnectionPool;

  const rows = async (text: string) => (await db.request().query(text)).recordset;
  const requestRow = async (id: number) => (await rows(`SELECT * FROM requests_general WHERE id = ${id}`))[0];
  const notesOf = (id: number) =>
    rows(`SELECT CAST(note AS nvarchar(max)) AS note, created_by FROM notes WHERE id_request = ${id} ORDER BY id_note`);

  /** Open treasury request, already registered in SAPSEND, with one open task. */
  async function createRequest(taskId: number, assignee: string) {
    const [created] = await rows(`
      INSERT INTO requests_general (id_company, id_requester, status_req, subject_request, id_treasury_requests)
      OUTPUT INSERTED.id VALUES (1, 'u-requester', 1, 'Payment', 900)`);
    await db.request().query(`INSERT INTO process_category_request_general (id_request_general, id_process_category) VALUES (${created.id}, 1)`);
    const [task] = await rows(`
      INSERT INTO task_request_general (id_request_general, id_task, id_status, id_assigned)
      OUTPUT INSERTED.id VALUES (${created.id}, ${taskId}, 4, '${assignee}')`);
    return { requestId: Number(created.id), taskId: Number(task.id) };
  }

  beforeAll(async () => {
    admin = await new mssql.ConnectionPool({ ...m.config, database: 'master' }).connect();
    await admin.request().batch(`CREATE DATABASE [${m.config.database}]`);
    db = await new mssql.ConnectionPool(m.config).connect();
    await db.request().batch(REQUEST_SCHEMA);
    await db.request().batch(REQUEST_SEED);
  });

  afterAll(async () => {
    vi.unstubAllGlobals();
    if (!admin) return;
    await (await getPool()).close();
    await mssql.connect(m.config).then((shared) => shared.close());
    await db?.close();
    await admin.request().batch(`ALTER DATABASE [${m.config.database}] SET SINGLE_USER WITH ROLLBACK IMMEDIATE; DROP DATABASE [${m.config.database}]`);
    await admin.close();
  });

  beforeEach(() => {
    m.sapsend.mockReset().mockResolvedValue(new Response(JSON.stringify({ applied: true }), { status: 200 }));
    m.background.length = 0;
    vi.stubGlobal('fetch', vi.fn(async () => Promise.reject(new Error('network is not allowed in this test'))));
  });

  it.each([
    { decision: 'schedules', status: 2, resolution: 'Pago Programado Correctamente', note: 'Programación Realizada' },
    { decision: 'rejects', status: 3, resolution: 'Soporte incompleto', note: 'Solicitud Rechazada: Soporte incompleto' },
  ])('$decision a payment: task, request and note are saved for the signed-in person', async ({ status, resolution, note }) => {
    const { requestId, taskId } = await createRequest(PAYMENT_TASK, 'u-owner');
    signIn('u-board');

    expect((await taskPOST(post({ id: taskId, id_status: status, id_assigned: 'u-board', resolution }))).status).toBe(200);
    expect((await closePOST(post({ id: requestId, status, id_technical: 'u-other', resolucion: resolution }))).status).toBe(200); // english-check-ignore: existing API field
    expect((await notePOST(post({ id_request: requestId, note, created_by: 'u-other' }))).status).toBe(201);
    await settle();

    const [task] = await rows(`SELECT * FROM task_request_general WHERE id = ${taskId}`);
    expect(task).toMatchObject({ id_status: status, id_executor_final: 'u-board' });
    const saved = await requestRow(requestId);
    expect(saved).toMatchObject({ status_req: status, id_executor_final: 'u-board', resolution });
    expect(saved.date_resolution).toBeInstanceOf(Date);
    expect(await notesOf(requestId)).toEqual([{ note, created_by: 'u-board' }]);
    expect(m.sapsend).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
  });

  it('answers 403 before the payment decision and leaves the request as it was', async () => {
    const { requestId } = await createRequest(PAYMENT_TASK, 'u-owner');
    signIn('u-board');
    expect((await closePOST(post({ id: requestId, status: 2, resolucion: 'x' }))).status).toBe(403); // english-check-ignore: existing API field
    expect(await requestRow(requestId)).toMatchObject({ status_req: 1, id_executor_final: null, resolution: null });
  });

  it('answers 403 to the board of another company, for closing and for notes', async () => {
    const { requestId, taskId } = await createRequest(PAYMENT_TASK, 'u-owner');
    await db.request().query(`UPDATE task_request_general SET id_status = 2, id_executor_final = 'u-board' WHERE id = ${taskId}`);
    signIn('u-other');
    expect((await closePOST(post({ id: requestId, status: 2 }))).status).toBe(403);
    expect((await notePOST(post({ id_request: requestId, note: 'hi' }))).status).toBe(403);
    expect(await requestRow(requestId)).toMatchObject({ status_req: 1 });
    expect(await notesOf(requestId)).toEqual([]);
  });

  it('answers 409 while another task is open', async () => {
    const { requestId, taskId } = await createRequest(PAYMENT_TASK, 'u-owner');
    await db.request().query(`INSERT INTO task_request_general (id_request_general, id_task, id_status, id_assigned) VALUES (${requestId}, ${ANOTHER_TASK}, 1, 'u-owner')`);
    signIn('u-board');
    expect((await taskPOST(post({ id: taskId, id_status: 2, id_assigned: 'u-board', resolution: 'ok' }))).status).toBe(200);
    expect((await closePOST(post({ id: requestId, status: 2 }))).status).toBe(409);
    expect(await requestRow(requestId)).toMatchObject({ status_req: 1 });
  });

  it('answers 401 without a session', async () => {
    const { requestId } = await createRequest(PAYMENT_TASK, 'u-owner');
    signIn('');
    m.session.id = '';
    expect((await closePOST(post({ id: requestId, status: 2 }))).status).toBe(401);
    expect((await notePOST(post({ id_request: requestId, note: 'hi' }))).status).toBe(401);
  });

  it('the authorization task, not the payment task, is what notifies SAPSEND', async () => {
    const { requestId, taskId } = await createRequest(AUTHORIZATION_TASK, 'u-owner');
    signIn('u-owner');
    expect((await taskPOST(post({ id: taskId, id_status: 2, id_assigned: 'u-owner', resolution: null }))).status).toBe(200);
    await settle();
    expect(m.sapsend).toHaveBeenCalledTimes(1);
    expect(m.sapsend.mock.calls[0][0]).toBe('updateStatus');
    expect(await requestRow(requestId)).toMatchObject({ sapsend_auth_status: 'sent' });
    expect(fetch).not.toHaveBeenCalled();
  });
});
