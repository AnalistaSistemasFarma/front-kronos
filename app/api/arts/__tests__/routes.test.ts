import { beforeEach, describe, expect, it, vi } from 'vitest';

// Arts traceability data routes (hotfix after PR #1416): session, subprocess
// permission and company filter. Session, permission and SQL are mocked.

const m = vi.hoisted(() => ({
  getServerSession: vi.fn(),
  getArtsTraceabilityCompanyIds: vi.fn(),
  connect: vi.fn(),
  query: vi.fn(),
  input: vi.fn(),
}));

vi.mock('next-auth', () => ({ getServerSession: m.getServerSession }));
vi.mock('../../auth/[...nextauth]/route', () => ({ authOptions: {} }));
vi.mock('../../../../dbconfig', () => ({ default: {} }));
vi.mock('../../../../lib/prisma', () => ({ prisma: {} }));
vi.mock('mssql', () => ({
  default: { connect: m.connect, Int: 'INT', NVarChar: 'NVARCHAR' },
}));
vi.mock('../../../../lib/arts/access', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../../lib/arts/access')>();
  return { ...actual, getArtsTraceabilityCompanyIds: m.getArtsTraceabilityCompanyIds };
});

import { GET as listGET } from '../list/route';
import { GET as newProductGET } from '../new-product/route';
import { GET as procedureGET } from '../procedure/route';
import { GET as requestGET } from '../request/route';

const ROUTES = [
  ['list', listGET],
  ['new-product', newProductGET],
  ['procedure', procedureGET],
  ['request', requestGET],
] as const;

const req = (name: string) => new Request(`http://x/api/arts/${name}?process=Artes`);

beforeEach(() => {
  for (const fn of Object.values(m)) fn.mockReset();
  m.getServerSession.mockResolvedValue({ user: { email: 'ana@gsslatam.com' } });
  m.getArtsTraceabilityCompanyIds.mockResolvedValue([2, 5]);
  const request = { input: m.input, query: m.query };
  m.input.mockReturnValue(request);
  m.query.mockResolvedValue({ recordset: [{ request_id: 1 }] });
  m.connect.mockResolvedValue({ request: () => request });
});

describe.each(ROUTES)('GET /api/arts/%s', (name, GET) => {
  it('401 without session and 403 without the subprocess, without touching the database', async () => {
    m.getServerSession.mockResolvedValue(null);
    expect((await GET(req(name) as never)).status).toBe(401);

    m.getServerSession.mockResolvedValue({ user: { email: 'ana@gsslatam.com' } });
    m.getArtsTraceabilityCompanyIds.mockResolvedValue([]);
    expect((await GET(req(name) as never)).status).toBe(403);
    expect(m.connect).not.toHaveBeenCalled();
  });

  it('200 limited to the companies where the user has the subprocess', async () => {
    const res = await GET(req(name) as never);
    expect(res.status).toBe(200);
    expect(m.getArtsTraceabilityCompanyIds).toHaveBeenCalledWith('ana@gsslatam.com');
    const sqlText = String(m.query.mock.calls[0][0]);
    expect(sqlText).toContain('AND rg.id_company IN (@artsCompany0, @artsCompany1)');
    expect(m.input).toHaveBeenCalledWith('artsCompany0', 'INT', 2);
    expect(m.input).toHaveBeenCalledWith('artsCompany1', 'INT', 5);
  });
});
