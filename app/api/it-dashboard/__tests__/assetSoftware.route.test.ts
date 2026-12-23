import { beforeEach, describe, expect, it, vi } from 'vitest';

// Dashboard TI «Software Asociado» (2026-12-23): session, access and DB are mocked.

const m = vi.hoisted(() => ({
  getServerSession: vi.fn(),
  canViewItDashboard: vi.fn(),
  loadAssetTypeName: vi.fn(),
  loadAllowedCompanies: vi.fn(),
  listAssetSoftware: vi.fn(),
  listSoftwareTargets: vi.fn(),
  createAssetSoftware: vi.fn(),
  updateAssetSoftware: vi.fn(),
  deleteAssetSoftware: vi.fn(),
  importAssetSoftware: vi.fn(),
  duplicateAssetSoftware: vi.fn(),
}));

vi.mock('next-auth', () => ({ getServerSession: m.getServerSession }));
vi.mock('../../auth/[...nextauth]/route', () => ({ authOptions: {} }));
vi.mock('../../../../lib/it-dashboard/access', () => ({ canViewItDashboard: m.canViewItDashboard }));
vi.mock('../../../../lib/it-dashboard/serverDb', () => ({ loadAssetTypeName: m.loadAssetTypeName }));
vi.mock('../../../../lib/it-dashboard/internetDb', () => ({ loadAllowedCompanies: m.loadAllowedCompanies }));
vi.mock('../../../../lib/it-dashboard/assetSoftwareDb', () => ({
  listAssetSoftware: m.listAssetSoftware,
  listSoftwareTargets: m.listSoftwareTargets,
  createAssetSoftware: m.createAssetSoftware,
  updateAssetSoftware: m.updateAssetSoftware,
  deleteAssetSoftware: m.deleteAssetSoftware,
  importAssetSoftware: m.importAssetSoftware,
  duplicateAssetSoftware: m.duplicateAssetSoftware,
}));

import { DELETE, GET, POST, PUT } from '../assets/[id]/software/route';

const EMAIL = 'user@example.com';
const ctx = { params: Promise.resolve({ id: '7' }) };
const body = { section: 'baseline', name: 'Antivirus' };
const req = (method: string, data?: unknown, q = '') =>
  new Request(`http://x/api/it-dashboard/assets/7/software${q}`, { method, body: data ? JSON.stringify(data) : undefined });

beforeEach(() => {
  for (const fn of Object.values(m)) fn.mockReset();
  m.getServerSession.mockResolvedValue({ user: { email: EMAIL } });
  m.canViewItDashboard.mockResolvedValue(true);
  m.loadAssetTypeName.mockResolvedValue({ type: 'SERVIDOR' });
  m.loadAllowedCompanies.mockResolvedValue([]);
  m.listAssetSoftware.mockResolvedValue([]);
  m.listSoftwareTargets.mockResolvedValue([{ id: 8 }]);
  m.createAssetSoftware.mockResolvedValue('ok');
  m.updateAssetSoftware.mockResolvedValue('ok');
  m.deleteAssetSoftware.mockResolvedValue(true);
  m.importAssetSoftware.mockResolvedValue({ imported: 1, skipped: 0 });
  m.duplicateAssetSoftware.mockResolvedValue({ copied: 4, assets: 2 });
});

describe('/api/it-dashboard/assets/[id]/software', () => {
  it('needs the permission and a server or computer', async () => {
    m.canViewItDashboard.mockResolvedValueOnce(false);
    expect((await POST(req('POST', body), ctx)).status).toBe(403);
    m.loadAssetTypeName.mockResolvedValueOnce({ type: 'IMPRESORAS' });
    expect((await POST(req('POST', body), ctx)).status).toBe(400);
    m.loadAssetTypeName.mockResolvedValueOnce(null);
    expect((await GET(req('GET'), ctx)).status).toBe(404);
    expect(m.createAssetSoftware).not.toHaveBeenCalled();
    m.loadAssetTypeName.mockResolvedValueOnce({ type: 'COMPUTADORES' });
    expect((await POST(req('POST', body), ctx)).status).toBe(201);
  });

  it('registers, imports, edits and deletes on its own asset', async () => {
    m.createAssetSoftware.mockResolvedValueOnce('duplicate');
    expect((await POST(req('POST', body), ctx)).status).toBe(409);
    expect((await POST(req('POST', { action: 'import', section: 'specialized', softwareIds: [4] }), ctx)).status).toBe(200);
    expect(m.importAssetSoftware).toHaveBeenCalledWith(7, 'specialized', [4], EMAIL);
    expect((await PUT(req('PUT', { ...body, id: 3 }), ctx)).status).toBe(200);
    expect(m.updateAssetSoftware).toHaveBeenCalledWith(7, 3, expect.objectContaining({ name: 'Antivirus', companyId: null }), EMAIL);
    expect((await DELETE(req('DELETE', undefined, '?id=3'), ctx)).status).toBe(200);
    expect(m.deleteAssetSoftware).toHaveBeenCalledWith(7, 3);
  });

  it('copies the chosen software to the chosen assets', async () => {
    expect(await (await GET(req('GET', undefined, '?targets=1'), ctx)).json()).toEqual({ targets: [{ id: 8 }] });
    const ok = await POST(req('POST', { action: 'duplicate', itemIds: [1, 2], assetIds: [8, 9, 8] }), ctx);
    expect(await ok.json()).toEqual({ copied: 4, assets: 2 });
    expect(m.duplicateAssetSoftware).toHaveBeenCalledWith(7, [1, 2], [8, 9], EMAIL);
    expect((await POST(req('POST', { action: 'duplicate', itemIds: [], assetIds: [8] }), ctx)).status).toBe(400);
    expect((await POST(req('POST', { action: 'duplicate', itemIds: [1], assetIds: [] }), ctx)).status).toBe(400);
    m.duplicateAssetSoftware.mockResolvedValueOnce({ copied: 0, assets: 0 });
    expect((await POST(req('POST', { action: 'duplicate', itemIds: [1], assetIds: [99] }), ctx)).status).toBe(400);
  });
});
