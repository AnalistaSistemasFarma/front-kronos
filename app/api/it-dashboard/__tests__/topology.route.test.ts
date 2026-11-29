import { beforeEach, describe, expect, it, vi } from 'vitest';

// Dashboard TI topology (2026-11-29): session, access and DB are mocked.

const m = vi.hoisted(() => ({
  getServerSession: vi.fn(),
  canViewItDashboard: vi.fn(),
  findAllowedCompany: vi.fn(),
  loadTopology: vi.fn(),
  assetBelongsToCompany: vi.fn(),
  assetAlreadyInTopology: vi.fn(),
  nodeInCompany: vi.fn(),
  createTopologyNode: vi.fn(),
  deleteTopologyBranch: vi.fn(),
}));

vi.mock('next-auth', () => ({ getServerSession: m.getServerSession }));
vi.mock('../../auth/[...nextauth]/route', () => ({ authOptions: {} }));
vi.mock('../../../../lib/it-dashboard/access', () => ({ canViewItDashboard: m.canViewItDashboard }));
vi.mock('../../../../lib/it-dashboard/internetDb', () => ({ findAllowedCompany: m.findAllowedCompany }));
vi.mock('../../../../lib/it-dashboard/topologyDb', () => ({
  loadTopology: m.loadTopology,
  assetBelongsToCompany: m.assetBelongsToCompany,
  assetAlreadyInTopology: m.assetAlreadyInTopology,
  nodeInCompany: m.nodeInCompany,
  createTopologyNode: m.createTopologyNode,
  deleteTopologyBranch: m.deleteTopologyBranch,
}));

import { DELETE, GET, POST } from '../topology/route';

const EMAIL = 'cristian.baldion@gsslatam.com';
const url = (q: string) => `http://x/api/it-dashboard/topology${q}`;
const post = (body: unknown) => new Request(url(''), { method: 'POST', body: JSON.stringify(body) });

beforeEach(() => {
  for (const fn of Object.values(m)) fn.mockReset();
  m.getServerSession.mockResolvedValue({ user: { email: EMAIL } });
  m.canViewItDashboard.mockResolvedValue(true);
  m.findAllowedCompany.mockResolvedValue('GSS');
  m.loadTopology.mockResolvedValue([{ id: 1 }]);
  m.assetBelongsToCompany.mockResolvedValue(true);
  m.assetAlreadyInTopology.mockResolvedValue(false);
  m.nodeInCompany.mockResolvedValue(true);
  m.deleteTopologyBranch.mockResolvedValue(2);
});

describe('/api/it-dashboard/topology', () => {
  it('guards: 401, 403 and company required', async () => {
    m.getServerSession.mockResolvedValueOnce(null);
    expect((await GET(new Request(url('?company=8')))).status).toBe(401);
    m.canViewItDashboard.mockResolvedValueOnce(false);
    expect((await GET(new Request(url('?company=8')))).status).toBe(403);
    expect((await GET(new Request(url('')))).status).toBe(400);
    const ok = await GET(new Request(url('?company=8')));
    expect(ok.status).toBe(200);
    expect(m.loadTopology).toHaveBeenCalledWith(8);
  });

  it('POST checks asset, duplicates and parent; then creates', async () => {
    m.assetBelongsToCompany.mockResolvedValueOnce(false);
    expect((await POST(post({ companyId: 8, assetId: 5 }))).status).toBe(400);
    m.assetAlreadyInTopology.mockResolvedValueOnce(true);
    expect((await POST(post({ companyId: 8, assetId: 5 }))).status).toBe(409);
    m.nodeInCompany.mockResolvedValueOnce(false);
    expect((await POST(post({ companyId: 8, assetId: 5, parentId: 77 }))).status).toBe(400);
    expect(m.createTopologyNode).not.toHaveBeenCalled();

    expect((await POST(post({ companyId: 8, assetId: 5, parentId: 1 }))).status).toBe(201);
    expect(m.createTopologyNode).toHaveBeenCalledWith(8, 5, 1, EMAIL);
    expect((await POST(post({ companyId: 8, assetId: 6 }))).status).toBe(201);
    expect(m.createTopologyNode).toHaveBeenLastCalledWith(8, 6, null, EMAIL);
  });

  it('DELETE removes a branch of that company', async () => {
    expect((await DELETE(new Request(url('?company=8')))).status).toBe(400);
    m.deleteTopologyBranch.mockResolvedValueOnce(0);
    expect((await DELETE(new Request(url('?company=8&node=9')))).status).toBe(404);
    expect((await DELETE(new Request(url('?company=8&node=1')))).status).toBe(200);
    expect(m.deleteTopologyBranch).toHaveBeenLastCalledWith(1, 8);
  });
});
