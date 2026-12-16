import { beforeEach, describe, expect, it, vi } from 'vitest';

// Help-desk routes closed in API phase 2 (after PR #1428): technician roster,
// session-only shared catalogs and the integration key on view-cases.
// Session, permissions and SQL are mocked.

const m = vi.hoisted(() => ({
  getServerSession: vi.fn(),
  checkHelpDeskOperatorAccess: vi.fn(),
  checkAdminPrivileges: vi.fn(),
  findUnique: vi.fn(),
  query: vi.fn(),
  input: vi.fn(),
  connect: vi.fn(),
}));

vi.mock('next-auth', () => ({ getServerSession: m.getServerSession }));
vi.mock('../../auth/[...nextauth]/route', () => ({ authOptions: {} }));
vi.mock('../../../../dbconfig', () => ({ default: {} }));
vi.mock('../../../../dbconfig.js', () => ({ default: {} }));
vi.mock('../../../../lib/prisma', () => ({ prisma: { user: { findUnique: m.findUnique } } }));
vi.mock('../../../../lib/access-control', () => ({ checkAdminPrivileges: m.checkAdminPrivileges }));
vi.mock('../../../../lib/help-desk/access', () => ({
  checkHelpDeskOperatorAccess: m.checkHelpDeskOperatorAccess,
}));

vi.mock('mssql', () => {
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
  return {
    default: {
      connect: m.connect,
      Transaction,
      Request,
      Int: 'INT',
      Text: 'TEXT',
      Date: 'DATE',
      NVarChar: type('NVARCHAR'),
    },
  };
});

import { POST as createTicketPOST } from '../create_ticket/route';
import { GET as casesDashboardGET } from '../view_cases_dashboard/route';
import { GET as requestersGET } from '../requesters/route';
import { GET as activitiesGET } from '../activities/route';
import { GET as categoriesGET } from '../categories/route';
import { GET as departmentsGET } from '../departments/route';
import { GET as subcategoriesGET } from '../subcategories/route';
import { GET as viewCasesGET } from '../view-cases/route';

type Handler = (req: Request) => Promise<Response>;

const EMAIL = 'tecnico@gsslatam.com';
const API_KEY = 'test-integration-key-0123456789';
const get = (path: string, headers: Record<string, string> = {}) =>
  new Request(`http://x/api/help-desk${path}`, { headers });

beforeEach(() => {
  for (const fn of Object.values(m)) fn.mockReset();
  vi.stubEnv('INTEGRATION_API_KEYS', API_KEY);
  m.getServerSession.mockResolvedValue({ user: { email: EMAIL } });
  m.checkHelpDeskOperatorAccess.mockResolvedValue(true);
  m.checkAdminPrivileges.mockResolvedValue(true);
  m.findUnique.mockResolvedValue({ role: 'user' });
  m.query.mockResolvedValue({ recordset: [{ id_case: 9, date: new Date('2026-12-01T00:00:00Z'), count: 1 }] });
  m.connect.mockResolvedValue({ request: () => ({ input: m.input, query: m.query }) });
});

const OPERATOR_ROUTES: Array<[string, Handler, () => Request, number]> = [
  ['GET /api/help-desk/view_cases_dashboard', casesDashboardGET as Handler, () => get('/view_cases_dashboard'), 200],
  ['GET /api/help-desk/requesters', requestersGET as Handler, () => get('/requesters?search=ana'), 200],
];

describe.each(OPERATOR_ROUTES)('%s (help-desk technician)', (_name, handler, makeReq, okStatus) => {
  it('401 without session and 403 outside the technician roster, without touching the database', async () => {
    m.getServerSession.mockResolvedValue(null);
    expect((await handler(makeReq())).status).toBe(401);

    m.getServerSession.mockResolvedValue({ user: { email: EMAIL } });
    m.checkHelpDeskOperatorAccess.mockResolvedValue(false);
    expect((await handler(makeReq())).status).toBe(403);
    expect(m.connect).not.toHaveBeenCalled();
  });

  it('answers to a technician', async () => {
    expect((await handler(makeReq())).status).toBe(okStatus);
    expect(m.checkHelpDeskOperatorAccess).toHaveBeenCalledWith(EMAIL);
    expect(m.query).toHaveBeenCalled();
  });
});

const CATALOG_ROUTES: Array<[string, Handler, () => Request]> = [
  ['GET /api/help-desk/activities', activitiesGET as Handler, () => get('/activities?subcategory_id=2')],
  ['GET /api/help-desk/categories', categoriesGET as Handler, () => get('/categories')],
  ['GET /api/help-desk/departments', departmentsGET as Handler, () => get('/departments')],
  ['GET /api/help-desk/subcategories', subcategoriesGET as Handler, () => get('/subcategories?category_id=1')],
];

describe.each(CATALOG_ROUTES)('%s (shared catalog)', (_name, handler, makeReq) => {
  it('401 without session, without touching the database', async () => {
    m.getServerSession.mockResolvedValue(null);
    expect((await handler(makeReq())).status).toBe(401);
    expect(m.connect).not.toHaveBeenCalled();
  });

  it('200 for any signed-in user (help desk, mail, IT dashboard, users, requests)', async () => {
    m.checkHelpDeskOperatorAccess.mockResolvedValue(false);
    expect((await handler(makeReq())).status).toBe(200);
  });
});

describe('GET /api/help-desk/view-cases (admin session or integration key)', () => {
  it('401 without session and without key, and with a wrong key', async () => {
    m.getServerSession.mockResolvedValue(null);
    expect((await viewCasesGET(get('/view-cases'))).status).toBe(401);
    expect((await viewCasesGET(get('/view-cases', { authorization: 'Bearer wrong-key' }))).status).toBe(401);
    expect(m.connect).not.toHaveBeenCalled();
  });

  it('403 for a signed-in user who is not an administrator', async () => {
    m.checkAdminPrivileges.mockResolvedValue(false);
    expect((await viewCasesGET(get('/view-cases'))).status).toBe(403);
    expect(m.connect).not.toHaveBeenCalled();
  });

  it('200 with the integration key (no session) and with an administrator session', async () => {
    m.getServerSession.mockResolvedValue(null);
    const byKey = await viewCasesGET(get('/view-cases', { authorization: `Bearer ${API_KEY}` }));
    expect(byKey.status).toBe(200);

    m.getServerSession.mockResolvedValue({ user: { email: EMAIL } });
    const bySession = await viewCasesGET(get('/view-cases'));
    expect(bySession.status).toBe(200);
    expect((await bySession.json()).count).toBe(1);
  });
});

describe('POST /api/help-desk/create_ticket (temporarily public for the mail-to-case flow)', () => {
  const makeReq = (headers: Record<string, string>) =>
    new Request('http://x/api/help-desk/create_ticket', {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headers },
      body: JSON.stringify({ requestType: 'Incidente', category: 1, asunto: 'PC', description: 'No enciende' }),
    });

  it('201 without session and without key (Power Automate sends no credential)', async () => {
    m.getServerSession.mockResolvedValue(null);
    expect((await createTicketPOST(makeReq({}))).status).toBe(201);
    expect(m.checkHelpDeskOperatorAccess).not.toHaveBeenCalled();
  });

  it('201 with a valid integration key', async () => {
    m.getServerSession.mockResolvedValue(null);
    expect((await createTicketPOST(makeReq({ authorization: `Bearer ${API_KEY}` }))).status).toBe(201);
  });

  it('201 for a signed-in user outside the technician roster', async () => {
    m.checkHelpDeskOperatorAccess.mockResolvedValue(false);
    expect((await createTicketPOST(makeReq({}))).status).toBe(201);
  });

  it('401 with a wrong key, without touching the database', async () => {
    expect((await createTicketPOST(makeReq({ authorization: 'Bearer wrong-key' }))).status).toBe(401);
    expect(m.connect).not.toHaveBeenCalled();
  });

  it('400 when required fields are missing', async () => {
    m.getServerSession.mockResolvedValue(null);
    const res = await createTicketPOST(
      new Request('http://x/api/help-desk/create_ticket', { method: 'POST', body: JSON.stringify({ asunto: 'x' }) })
    );
    expect(res.status).toBe(400);
    expect(m.connect).not.toHaveBeenCalled();
  });
});
