import { beforeEach, describe, expect, it, vi } from 'vitest';

// Orion integration health (API phase 2 after PR #1428): it shows internal
// configuration, so it needs an admin session or the integration API key.
// Session, admin check and the Orion client are mocked.

const m = vi.hoisted(() => ({
  getServerSession: vi.fn(),
  checkAdminPrivileges: vi.fn(),
  findUnique: vi.fn(),
  getOrionDocumentByRef: vi.fn(),
}));

vi.mock('next-auth', () => ({ getServerSession: m.getServerSession }));
vi.mock('../../../auth/[...nextauth]/route', () => ({ authOptions: {} }));
vi.mock('@/lib/prisma', () => ({ prisma: { user: { findUnique: m.findUnique } } }));
vi.mock('@/lib/access-control', () => ({ checkAdminPrivileges: m.checkAdminPrivileges }));
vi.mock('@/lib/orion/config', () => ({
  getOrionConfig: () => ({
    enabled: true,
    apiBaseUrl: 'http://orion.local',
    embedOrigin: 'http://orion.local',
    tenantMap: { '1': 'gss' },
    integrationApiKey: 'x',
  }),
  getOrionSignatureProfileUrl: () => 'http://orion.local/profile',
  buildOrionExternalRef: (id: number) => `kronos-${id}`,
}));
vi.mock('@/lib/orion/client', () => ({ getOrionDocumentByRef: m.getOrionDocumentByRef }));

import { GET } from '../health/route';

const API_KEY = 'test-integration-key-0123456789';
const req = (headers: Record<string, string> = {}) =>
  new Request('http://x/api/integrations/orion/health', { headers });

beforeEach(() => {
  for (const fn of Object.values(m)) fn.mockReset();
  vi.stubEnv('INTEGRATION_API_KEYS', API_KEY);
  m.getServerSession.mockResolvedValue({ user: { email: 'admin@gsslatam.com' } });
  m.checkAdminPrivileges.mockResolvedValue(true);
  m.findUnique.mockResolvedValue({ role: 'user' });
  m.getOrionDocumentByRef.mockResolvedValue({ ok: true, status: 404 });
});

describe('GET /api/integrations/orion/health', () => {
  it('401 without session or key, 403 for a non-admin user; Orion is not called', async () => {
    m.getServerSession.mockResolvedValue(null);
    expect((await GET(req())).status).toBe(401);
    expect((await GET(req({ authorization: 'Bearer wrong' }))).status).toBe(401);

    m.getServerSession.mockResolvedValue({ user: { email: 'ana@gsslatam.com' } });
    m.checkAdminPrivileges.mockResolvedValue(false);
    expect((await GET(req())).status).toBe(403);
    expect(m.getOrionDocumentByRef).not.toHaveBeenCalled();
  });

  it('200 for an administrator and with the integration key', async () => {
    const res = await GET(req());
    expect(res.status).toBe(200);
    expect((await res.json()).orionReachable).toBe(true);

    m.getServerSession.mockResolvedValue(null);
    expect((await GET(req({ authorization: `Bearer ${API_KEY}` }))).status).toBe(200);
  });
});
