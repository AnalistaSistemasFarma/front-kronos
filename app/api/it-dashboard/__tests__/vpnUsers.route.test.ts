import { beforeEach, describe, expect, it, vi } from 'vitest';

// Dashboard TI «Usuarios VPN» (2026-12-23): session, access and DB are mocked.

const m = vi.hoisted(() => ({
  getServerSession: vi.fn(),
  canViewItDashboard: vi.fn(),
  findAllowedCompany: vi.fn(),
  loadAllowedCompanies: vi.fn(),
  listVpnUsers: vi.fn(),
  createVpnUser: vi.fn(),
  updateVpnUser: vi.fn(),
  deleteVpnUser: vi.fn(),
  importVpnUsers: vi.fn(),
}));

vi.mock('next-auth', () => ({ getServerSession: m.getServerSession }));
vi.mock('../../auth/[...nextauth]/route', () => ({ authOptions: {} }));
vi.mock('../../../../lib/it-dashboard/access', () => ({ canViewItDashboard: m.canViewItDashboard }));
vi.mock('../../../../lib/it-dashboard/internetDb', () => ({
  findAllowedCompany: m.findAllowedCompany,
  loadAllowedCompanies: m.loadAllowedCompanies,
}));
vi.mock('../../../../lib/it-dashboard/vpnUsersDb', () => ({
  listVpnUsers: m.listVpnUsers,
  createVpnUser: m.createVpnUser,
  updateVpnUser: m.updateVpnUser,
  deleteVpnUser: m.deleteVpnUser,
  importVpnUsers: m.importVpnUsers,
}));

import { DELETE, GET, POST, PUT } from '../software/vpn-users/route';

const EMAIL = 'user@example.com';
const body = { username: 'ana', companyId: 8, enabled: true };
const req = (method: string, data?: unknown, q = '') =>
  new Request(`http://x/api/it-dashboard/software/vpn-users${q}`, { method, body: data ? JSON.stringify(data) : undefined });

beforeEach(() => {
  for (const fn of Object.values(m)) fn.mockReset();
  m.getServerSession.mockResolvedValue({ user: { email: EMAIL } });
  m.canViewItDashboard.mockResolvedValue(true);
  m.findAllowedCompany.mockResolvedValue('GSS');
  m.loadAllowedCompanies.mockResolvedValue([{ id: 8, name: 'GSS' }]);
  m.listVpnUsers.mockResolvedValue([]);
  m.createVpnUser.mockResolvedValue('ok');
  m.updateVpnUser.mockResolvedValue('ok');
  m.deleteVpnUser.mockResolvedValue(true);
  m.importVpnUsers.mockResolvedValue({ created: 1, updated: 0, unchanged: 0 });
});

describe('/api/it-dashboard/software/vpn-users', () => {
  it('guards every method; nothing is written', async () => {
    m.canViewItDashboard.mockResolvedValue(false);
    const all = await Promise.all([GET(req('GET')), POST(req('POST', body)), PUT(req('PUT', { ...body, id: 1 })), DELETE(req('DELETE', undefined, '?id=1'))]);
    expect(all.map((r) => r.status)).toEqual([403, 403, 403, 403]);
    for (const fn of [m.createVpnUser, m.updateVpnUser, m.deleteVpnUser, m.importVpnUsers]) expect(fn).not.toHaveBeenCalled();
  });

  it('registers, edits and deletes', async () => {
    expect((await POST(req('POST', body))).status).toBe(201);
    expect(m.createVpnUser).toHaveBeenCalledWith(body, EMAIL);
    m.createVpnUser.mockResolvedValueOnce('duplicate');
    expect((await POST(req('POST', body))).status).toBe(409);
    expect((await PUT(req('PUT', { ...body, id: 3, enabled: false }))).status).toBe(200);
    expect(m.updateVpnUser).toHaveBeenCalledWith(3, { ...body, enabled: false }, EMAIL);
    expect((await DELETE(req('DELETE', undefined, '?id=3'))).status).toBe(200);
    m.deleteVpnUser.mockResolvedValueOnce(false);
    expect((await DELETE(req('DELETE', undefined, '?id=9'))).status).toBe(404);
  });

  it('imports only valid rows of allowed companies', async () => {
    expect((await POST(req('POST', { action: 'import', rows: [body] }))).status).toBe(200);
    expect(m.importVpnUsers).toHaveBeenCalledWith([body], EMAIL);
    expect((await POST(req('POST', { action: 'import', rows: [] }))).status).toBe(400);
    expect((await POST(req('POST', { action: 'import', rows: [{ ...body, companyId: 5 }] }))).status).toBe(400);
    expect(m.importVpnUsers).toHaveBeenCalledTimes(1);
  });
});
