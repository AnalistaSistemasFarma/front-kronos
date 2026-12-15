import { beforeEach, describe, expect, it, vi } from 'vitest';

// Dashboard TI change control (2026-11-29): session, access and DB are mocked.

const m = vi.hoisted(() => ({
  getServerSession: vi.fn(),
  canViewItDashboard: vi.fn(),
  loadChangeLinks: vi.fn(),
  loadChangeProcesses: vi.fn(),
  searchChangeRequests: vi.fn(),
  isChangeRequest: vi.fn(),
  createChangeLink: vi.fn(),
  deleteChangeLink: vi.fn(),
  loadAssetTypeName: vi.fn(),
  loadSoftwareById: vi.fn(),
}));

vi.mock('next-auth', () => ({ getServerSession: m.getServerSession }));
vi.mock('../../auth/[...nextauth]/route', () => ({ authOptions: {} }));
vi.mock('../../../../lib/it-dashboard/access', () => ({ canViewItDashboard: m.canViewItDashboard }));
vi.mock('../../../../lib/it-dashboard/changeControlDb', () => ({
  loadChangeLinks: m.loadChangeLinks,
  loadChangeProcesses: m.loadChangeProcesses,
  searchChangeRequests: m.searchChangeRequests,
  isChangeRequest: m.isChangeRequest,
  createChangeLink: m.createChangeLink,
  deleteChangeLink: m.deleteChangeLink,
}));
vi.mock('../../../../lib/it-dashboard/serverDb', () => ({ loadAssetTypeName: m.loadAssetTypeName }));
vi.mock('../../../../lib/it-dashboard/softwareDb', () => ({ loadSoftwareById: m.loadSoftwareById }));

import { DELETE, GET, POST } from '../change-control/route';

const EMAIL = 'cristian.baldion@gsslatam.com';
const url = (q: string) => `http://x/api/it-dashboard/change-control${q}`;
const post = (body: unknown) => new Request(url(''), { method: 'POST', body: JSON.stringify(body) });

beforeEach(() => {
  for (const fn of Object.values(m)) fn.mockReset();
  m.getServerSession.mockResolvedValue({ user: { email: EMAIL } });
  m.canViewItDashboard.mockResolvedValue(true);
  m.loadSoftwareById.mockResolvedValue({ id: 5 });
  m.loadAssetTypeName.mockResolvedValue({ type: 'SERVIDOR' });
  m.loadChangeLinks.mockResolvedValue([{ linkId: 1, requestId: 10121 }]);
  m.loadChangeProcesses.mockResolvedValue([{ id: 289, name: 'Control de cambios de Tecnología' }]);
  m.searchChangeRequests.mockResolvedValue([{ requestId: 10122 }]);
  m.isChangeRequest.mockResolvedValue(true);
  m.deleteChangeLink.mockResolvedValue(true);
});

describe('/api/it-dashboard/change-control', () => {
  it('guards: 401 / 403; invalid target 400; asset must be server or Fortinet', async () => {
    m.getServerSession.mockResolvedValueOnce(null);
    expect((await GET(new Request(url('?type=software&id=5')))).status).toBe(401);
    m.canViewItDashboard.mockResolvedValueOnce(false);
    expect((await GET(new Request(url('?type=software&id=5')))).status).toBe(403);
    expect((await GET(new Request(url('?type=user&id=5')))).status).toBe(400);
    m.loadAssetTypeName.mockResolvedValueOnce({ type: 'COMPUTADORES' });
    expect((await GET(new Request(url('?type=asset&id=7')))).status).toBe(400);
    m.loadSoftwareById.mockResolvedValueOnce(null);
    expect((await GET(new Request(url('?type=software&id=9')))).status).toBe(404);
  });

  it('GET returns links and processes, or search candidates', async () => {
    const res = await GET(new Request(url('?type=asset&id=7')));
    expect(res.status).toBe(200);
    expect(m.loadChangeLinks).toHaveBeenCalledWith('asset', 7);
    expect((await res.json()).processes).toHaveLength(1);

    const s = await GET(new Request(url('?type=software&id=5&search=SAP')));
    expect(m.searchChangeRequests).toHaveBeenCalledWith('software', 5, 'SAP');
    expect((await s.json()).candidates).toEqual([{ requestId: 10122 }]);
  });

  it('POST links only change control requests', async () => {
    m.isChangeRequest.mockResolvedValueOnce(false);
    expect((await POST(post({ type: 'software', id: 5, requestId: 99 }))).status).toBe(400);
    expect(m.createChangeLink).not.toHaveBeenCalled();

    const ok = await POST(post({ type: 'software', id: 5, requestId: 10122, note: 'Actualización' }));
    expect(ok.status).toBe(201);
    expect(m.createChangeLink).toHaveBeenCalledWith('software', 5, 10122, 'Actualización', EMAIL);
  });

  it('DELETE removes a link of that target', async () => {
    expect((await DELETE(new Request(url('?type=software&id=5')))).status).toBe(400);
    m.deleteChangeLink.mockResolvedValueOnce(false);
    expect((await DELETE(new Request(url('?type=software&id=5&link=9')))).status).toBe(404);
    expect((await DELETE(new Request(url('?type=software&id=5&link=1')))).status).toBe(200);
    expect(m.deleteChangeLink).toHaveBeenLastCalledWith('software', 5, 1);
  });
});
