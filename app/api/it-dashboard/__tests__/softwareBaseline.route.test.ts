import { beforeEach, describe, expect, it, vi } from 'vitest';

// Dashboard TI «Línea Base» (2026-12-23): session, access and DB are mocked.

const m = vi.hoisted(() => ({
  getServerSession: vi.fn(),
  canViewItDashboard: vi.fn(),
  findAllowedCompany: vi.fn(),
  listBaseline: vi.fn(),
  createBaseline: vi.fn(),
  updateBaseline: vi.fn(),
  deleteBaseline: vi.fn(),
  importBaseline: vi.fn(),
}));

vi.mock('next-auth', () => ({ getServerSession: m.getServerSession }));
vi.mock('../../auth/[...nextauth]/route', () => ({ authOptions: {} }));
vi.mock('../../../../lib/it-dashboard/access', () => ({ canViewItDashboard: m.canViewItDashboard }));
vi.mock('../../../../lib/it-dashboard/internetDb', () => ({ findAllowedCompany: m.findAllowedCompany }));
vi.mock('../../../../lib/it-dashboard/softwareBaselineDb', () => ({
  listBaseline: m.listBaseline,
  createBaseline: m.createBaseline,
  updateBaseline: m.updateBaseline,
  deleteBaseline: m.deleteBaseline,
  importBaseline: m.importBaseline,
}));

import { DELETE, GET, POST, PUT } from '../software/baseline/route';

const EMAIL = 'user@example.com';
const body = { section: 'baseline', name: 'Antivirus', companyId: 8 };
const req = (method: string, data?: unknown, q = '') =>
  new Request(`http://x/api/it-dashboard/software/baseline${q}`, { method, body: data ? JSON.stringify(data) : undefined });

beforeEach(() => {
  for (const fn of Object.values(m)) fn.mockReset();
  m.getServerSession.mockResolvedValue({ user: { email: EMAIL } });
  m.canViewItDashboard.mockResolvedValue(true);
  m.findAllowedCompany.mockResolvedValue('GSS');
  m.listBaseline.mockResolvedValue([]);
  m.createBaseline.mockResolvedValue('ok');
  m.updateBaseline.mockResolvedValue('ok');
  m.deleteBaseline.mockResolvedValue(true);
  m.importBaseline.mockResolvedValue({ imported: 2, skipped: 0 });
});

describe('/api/it-dashboard/software/baseline', () => {
  it('guards every method; nothing is written', async () => {
    m.canViewItDashboard.mockResolvedValue(false);
    const all = await Promise.all([GET(req('GET')), POST(req('POST', body)), PUT(req('PUT', { ...body, id: 1 })), DELETE(req('DELETE', undefined, '?id=1'))]);
    expect(all.map((r) => r.status)).toEqual([403, 403, 403, 403]);
    for (const fn of [m.createBaseline, m.updateBaseline, m.deleteBaseline, m.importBaseline]) expect(fn).not.toHaveBeenCalled();
  });

  it('registers, rejects an unknown company and reports duplicates', async () => {
    expect((await POST(req('POST', body))).status).toBe(201);
    expect(m.createBaseline).toHaveBeenCalledWith(expect.objectContaining({ companyId: 8, name: 'Antivirus' }), EMAIL);
    m.findAllowedCompany.mockResolvedValueOnce(null);
    expect((await POST(req('POST', body))).status).toBe(400);
    m.createBaseline.mockResolvedValueOnce('duplicate');
    expect((await POST(req('POST', body))).status).toBe(409);
  });

  it('imports the chosen records', async () => {
    const r = await POST(req('POST', { action: 'import', section: 'specialized', softwareIds: [4, 5] }));
    expect(await r.json()).toEqual({ imported: 2, skipped: 0 });
    expect(m.importBaseline).toHaveBeenCalledWith('specialized', [4, 5], EMAIL);
    expect((await POST(req('POST', { action: 'import', section: 'specialized', softwareIds: [] }))).status).toBe(400);
  });

  it('edits and deletes; 404 when the record does not exist', async () => {
    expect((await PUT(req('PUT', { ...body, id: 3 }))).status).toBe(200);
    m.updateBaseline.mockResolvedValueOnce('not-found');
    expect((await PUT(req('PUT', { ...body, id: 9 }))).status).toBe(404);
    expect((await DELETE(req('DELETE', undefined, '?id=3'))).status).toBe(200);
    m.deleteBaseline.mockResolvedValueOnce(false);
    expect((await DELETE(req('DELETE', undefined, '?id=9'))).status).toBe(404);
  });
});
