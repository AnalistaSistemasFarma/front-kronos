import { beforeEach, describe, expect, it, vi } from 'vitest';

// Assets API (phase 2 after PR #1428): every route needs a session and the
// assets subprocess. Session, permission and SQL are mocked.

const m = vi.hoisted(() => ({
  getServerSession: vi.fn(),
  getAssetsAccess: vi.fn(),
  query: vi.fn(),
  input: vi.fn(),
  connect: vi.fn(),
}));

vi.mock('next-auth', () => ({ getServerSession: m.getServerSession }));
vi.mock('../../auth/[...nextauth]/route', () => ({ authOptions: {} }));
vi.mock('../../../../dbconfig', () => ({ default: {} }));
vi.mock('../../../../lib/prisma', () => ({ prisma: {} }));
vi.mock('../../../../lib/assets/access', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../../lib/assets/access')>();
  return { ...actual, getAssetsAccess: m.getAssetsAccess };
});

vi.mock('mssql', () => {
  const request = () => ({ input: m.input, query: m.query });
  class Transaction {
    begin = vi.fn().mockResolvedValue(undefined);
    commit = vi.fn().mockResolvedValue(undefined);
    rollback = vi.fn().mockResolvedValue(undefined);
  }
  class Request {
    input = (...args: unknown[]) => {
      m.input(...args);
      return this;
    };
    query = (text: string) => m.query(text);
  }
  const type = (name: string) => Object.assign(() => name, { toString: () => name });
  const sql = {
    connect: m.connect,
    Transaction,
    Request,
    Int: 'INT',
    TinyInt: 'TINYINT',
    Bit: 'BIT',
    Text: 'TEXT',
    Date: 'DATE',
    DateTime: 'DATETIME',
    NVarChar: type('NVARCHAR'),
    Decimal: type('DECIMAL'),
    request,
  };
  return { default: sql };
});
vi.mock('../../../../lib/mssqlPool', async () => {
  const sql = (await import('mssql')).default;
  const pool = { request: () => ({ input: m.input, query: m.query }) };
  return { sql, getPool: async () => pool, withMssqlPool: async (fn: (p: unknown) => unknown) => fn(pool) };
});

import { GET as listGET } from '../route';
import { GET as detailGET } from '../[id]/route';
import { GET as consultsGET } from '../consults-assets/route';
import { POST as createPOST } from '../create_asset/route';
import { PATCH as updatePATCH } from '../update_asset/route';
import { POST as typesPOST } from '../types/route';
import { POST as documentsPOST } from '../documents/route';
import { GET as consultDocumentGET } from '../documents/consult-document/route';
import { POST as createUserPOST } from '../documents/create-user/route';
import { GET as documentExistsGET } from '../documents/exists/route';
import { PATCH as updateDocumentPATCH } from '../documents/update-document/route';
import { GET as logsGET } from '../logs/route';
import { POST as createLogPOST } from '../logs/create_log/route';

type Handler = (req: Request, ctx?: unknown) => Promise<Response>;

const READ = { canRead: true, canWrite: false, canListCompanies: true };
const WRITE = { canRead: true, canWrite: true, canListCompanies: true };
const NONE = { canRead: false, canWrite: false, canListCompanies: false };
const COMPANIES_ONLY = { canRead: false, canWrite: false, canListCompanies: true };

const get = (path: string) => new Request(`http://x/api/assets${path}`);
const send = (method: string, path: string, body: unknown) =>
  new Request(`http://x/api/assets${path}`, { method, body: JSON.stringify(body) });

// [name, handler, request factory, context, access needed, success status]
const ROUTES: Array<[string, Handler, () => Request, unknown, typeof READ, number]> = [
  ['GET /api/assets', listGET as Handler, () => get('?serial=A1'), undefined, READ, 200],
  ['GET /api/assets/[id]', detailGET as Handler, () => get('/5'), { params: Promise.resolve({ id: '5' }) }, READ, 200],
  ['GET /api/assets/documents/consult-document', consultDocumentGET as Handler, () => get('/documents/consult-document?idAsset=5'), undefined, READ, 200],
  ['GET /api/assets/documents/exists', documentExistsGET as Handler, () => get('/documents/exists?idAsset=5'), undefined, READ, 200],
  ['GET /api/assets/logs', logsGET as Handler, () => get('/logs?idAsset=5'), undefined, READ, 200],
  ['POST /api/assets/create_asset', createPOST as Handler, () => send('POST', '/create_asset', { name: 'PC', model: 'X', serial: 'S1', id_subtype_asset: 1, id_user_asset: 1, id_status_asset: 1, id_company_asset: 1 }), undefined, WRITE, 201],
  ['PATCH /api/assets/update_asset', updatePATCH as Handler, () => send('PATCH', '/update_asset', { id: 5, name: 'PC' }), undefined, WRITE, 200],
  ['POST /api/assets/types', typesPOST as Handler, () => send('POST', '/types', { name: 'Tablet' }), undefined, WRITE, 201],
  ['POST /api/assets/documents', documentsPOST as Handler, () => send('POST', '/documents', { id_assets: 5, id_user_asset: 2 }), undefined, WRITE, 201],
  ['POST /api/assets/documents/create-user', createUserPOST as Handler, () => send('POST', '/documents/create-user', { usuario: 'Ana', id_department: 1 }), undefined, WRITE, 201],
  ['PATCH /api/assets/documents/update-document', updateDocumentPATCH as Handler, () => send('PATCH', '/documents/update-document', { id: 3, id_assets: 5 }), undefined, WRITE, 200],
  ['POST /api/assets/logs/create_log', createLogPOST as Handler, () => send('POST', '/logs/create_log', { mensaje: 'nota', idAsset: 5 }), undefined, WRITE, 201],
];

beforeEach(() => {
  for (const fn of Object.values(m)) fn.mockReset();
  m.getServerSession.mockResolvedValue({ user: { email: 'ana@gsslatam.com' } });
  m.getAssetsAccess.mockResolvedValue(WRITE);
  m.query.mockImplementation(async (text: string) =>
    /FROM type_asset WITH \(UPDLOCK/.test(text) ? { recordset: [] } : { recordset: [{ id: 7 }] }
  );
  m.connect.mockResolvedValue({ request: () => ({ input: m.input, query: m.query }) });
});

describe.each(ROUTES)('%s', (_name, handler, makeReq, ctx, allowed, okStatus) => {
  it('401 without session and 403 without permission, without touching the database', async () => {
    m.getServerSession.mockResolvedValue(null);
    expect((await handler(makeReq(), ctx)).status).toBe(401);

    m.getServerSession.mockResolvedValue({ user: { email: 'ana@gsslatam.com' } });
    m.getAssetsAccess.mockResolvedValue(allowed === WRITE ? READ : NONE);
    expect((await handler(makeReq(), ctx)).status).toBe(403);
    expect(m.query).not.toHaveBeenCalled();
    expect(m.connect).not.toHaveBeenCalled();
  });

  it('answers with the permission of the module', async () => {
    m.getAssetsAccess.mockResolvedValue(allowed);
    const res = await handler(makeReq(), ctx);
    expect(res.status).toBe(okStatus);
    expect(m.getAssetsAccess).toHaveBeenCalledWith('ana@gsslatam.com');
    expect(m.query).toHaveBeenCalled();
  });
});

describe('GET /api/assets/consults-assets', () => {
  it('401 without session and 403 without any assets or payment scheduler permission', async () => {
    m.getServerSession.mockResolvedValue(null);
    expect((await consultsGET(get('/consults-assets'))).status).toBe(401);
    m.getServerSession.mockResolvedValue({ user: { email: 'ana@gsslatam.com' } });
    m.getAssetsAccess.mockResolvedValue(NONE);
    expect((await consultsGET(get('/consults-assets'))).status).toBe(403);
    expect(m.query).not.toHaveBeenCalled();
  });

  it('assets readers get every list', async () => {
    m.getAssetsAccess.mockResolvedValue(READ);
    const res = await consultsGET(get('/consults-assets'));
    expect(res.status).toBe(200);
    expect(m.query).toHaveBeenCalledTimes(6);
    const body = await res.json();
    expect(body.users).toHaveLength(1);
  });

  it('payment scheduler users get only the company list (no asset users)', async () => {
    m.getAssetsAccess.mockResolvedValue(COMPANIES_ONLY);
    const res = await consultsGET(get('/consults-assets'));
    expect(res.status).toBe(200);
    expect(m.query).toHaveBeenCalledTimes(1);
    expect(String(m.query.mock.calls[0][0])).toContain('FROM\n            company c');
    const body = await res.json();
    expect(body.companies).toHaveLength(1);
    expect(body.users).toEqual([]);
  });
});
