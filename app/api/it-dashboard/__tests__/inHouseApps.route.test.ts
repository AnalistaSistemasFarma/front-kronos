import { beforeEach, describe, expect, it, vi } from 'vitest';

// Dashboard TI own applications: session, access, DB, GitHub and ports are mocked.

const m = vi.hoisted(() => ({
  getServerSession: vi.fn(),
  canViewItDashboard: vi.fn(),
  findAllowedCompany: vi.fn(),
  loadInHouseApps: vi.fn(),
  loadInHouseAppById: vi.fn(),
  createInHouseApp: vi.fn(),
  updateInHouseApp: vi.fn(),
  deleteInHouseApp: vi.fn(),
  isAllowedRepository: vi.fn(),
  mainLanguages: vi.fn(),
  githubActivity: vi.fn(),
  githubStack: vi.fn(),
  checkPortList: vi.fn(),
  checkPublicPorts: vi.fn(),
}));

vi.mock('next-auth', () => ({ getServerSession: m.getServerSession }));
vi.mock('../../auth/[...nextauth]/route', () => ({ authOptions: {} }));
vi.mock('../../../../lib/it-dashboard/access', () => ({ canViewItDashboard: m.canViewItDashboard }));
vi.mock('../../../../lib/it-dashboard/internetDb', () => ({ findAllowedCompany: m.findAllowedCompany }));
vi.mock('../../../../lib/it-dashboard/inHouseAppsDb', () => ({
  loadInHouseApps: m.loadInHouseApps,
  loadInHouseAppById: m.loadInHouseAppById,
  createInHouseApp: m.createInHouseApp,
  updateInHouseApp: m.updateInHouseApp,
  deleteInHouseApp: m.deleteInHouseApp,
}));
vi.mock('../../../../lib/it-dashboard/githubActivity', () => ({
  GithubError: class GithubError extends Error {},
  isAllowedRepository: m.isAllowedRepository,
  mainLanguages: m.mainLanguages,
  githubActivity: m.githubActivity,
  githubStack: m.githubStack,
}));
vi.mock('../../../../lib/it-dashboard/nocPorts', () => ({ checkPortList: m.checkPortList }));
vi.mock('../../../../lib/it-dashboard/publicPorts', () => ({ checkPublicPorts: m.checkPublicPorts }));

import { GithubError } from '../../../../lib/it-dashboard/githubActivity';
import { GET, POST } from '../in-house-apps/route';
import { DELETE, PUT } from '../in-house-apps/[id]/route';
import { GET as GET_GITHUB } from '../in-house-apps/[id]/github/route';
import { GET as GET_PORTS } from '../in-house-apps/[id]/ports/route';

const EMAIL = 'user@example.com';
const URL_BASE = 'http://x/api/it-dashboard/in-house-apps';
const ctx = (id: string) => ({ params: Promise.resolve({ id }) });
const send = (method: string, body: unknown) => new Request(URL_BASE, { method, body: JSON.stringify(body) });
const APP = { id: 3, url: 'https://app.example.com', repository: 'acme/app', branches: ['main', 'testing'], servers: [{ id: 9, host: '10.0.0.1', ports: [{ port: 443, label: '', exposure: 'internal' }] }] };

beforeEach(() => {
  for (const fn of Object.values(m)) fn.mockReset();
  m.getServerSession.mockResolvedValue({ user: { email: EMAIL } });
  m.canViewItDashboard.mockResolvedValue(true);
  m.findAllowedCompany.mockResolvedValue('GSS');
  m.loadInHouseApps.mockResolvedValue([APP]);
  m.loadInHouseAppById.mockResolvedValue(APP);
  m.createInHouseApp.mockResolvedValue(APP);
  m.updateInHouseApp.mockResolvedValue(APP);
  m.deleteInHouseApp.mockResolvedValue(true);
  m.isAllowedRepository.mockReturnValue(true);
  m.mainLanguages.mockResolvedValue(['TypeScript']);
  m.githubActivity.mockResolvedValue({ commits: [] });
  m.githubStack.mockResolvedValue({ languages: [], dependencies: [] });
  m.checkPortList.mockResolvedValue([{ port: 443, label: '', exposure: 'internal', state: 'open' }]);
  m.checkPublicPorts.mockResolvedValue({ status: 'checked', answering: [443] });
});

describe('/api/it-dashboard/in-house-apps', () => {
  it('every route rejects users without access', async () => {
    m.canViewItDashboard.mockResolvedValue(false);
    const answers = await Promise.all([
      GET(new Request(URL_BASE)),
      POST(send('POST', { name: 'A' })),
      PUT(send('PUT', { name: 'A' }), ctx('3')),
      DELETE(new Request(URL_BASE), ctx('3')),
      GET_GITHUB(new Request(URL_BASE), ctx('3')),
      GET_PORTS(new Request(URL_BASE), ctx('3')),
    ]);
    expect(answers.map((r) => r.status)).toEqual([403, 403, 403, 403, 403, 403]);
    m.getServerSession.mockResolvedValueOnce(null);
    expect((await GET(new Request(URL_BASE))).status).toBe(401);
  });

  it('POST validates and takes the languages from GitHub when empty', async () => {
    expect((await POST(send('POST', { name: '' }))).status).toBe(400);
    m.isAllowedRepository.mockReturnValueOnce(false);
    expect((await POST(send('POST', { name: 'A', repository: 'other/app' }))).status).toBe(400);
    m.findAllowedCompany.mockResolvedValueOnce(null);
    expect((await POST(send('POST', { name: 'A', companyId: 99 }))).status).toBe(400);
    expect(m.createInHouseApp).not.toHaveBeenCalled();
    expect((await POST(send('POST', { name: 'A', repository: 'acme/app' }))).status).toBe(201);
    expect(m.createInHouseApp).toHaveBeenCalledWith(expect.objectContaining({ languages: ['TypeScript'] }), EMAIL);
  });

  it('PUT and DELETE answer 404 for a missing record', async () => {
    m.loadInHouseAppById.mockResolvedValueOnce(null);
    expect((await PUT(send('PUT', { name: 'A' }), ctx('8'))).status).toBe(404);
    expect((await PUT(send('PUT', { name: 'A' }), ctx('3'))).status).toBe(200);
    m.deleteInHouseApp.mockResolvedValueOnce(false);
    expect((await DELETE(new Request(URL_BASE), ctx('8'))).status).toBe(404);
    expect((await DELETE(new Request(URL_BASE), ctx('3'))).status).toBe(200);
  });

  it('GitHub: registered branches only, and a readable error', async () => {
    expect((await GET_GITHUB(new Request(`${URL_BASE}?branch=secret`), ctx('3'))).status).toBe(400);
    expect((await GET_GITHUB(new Request(`${URL_BASE}?branch=testing`), ctx('3'))).status).toBe(200);
    expect(m.githubActivity).toHaveBeenCalledWith('acme/app', 'testing');
    m.githubActivity.mockRejectedValueOnce(new GithubError('Sin llave'));
    const res = await GET_GITHUB(new Request(URL_BASE), ctx('3'));
    expect(res.status).toBe(502);
    expect((await res.json()).error).toBe('Sin llave');
  });

  it('ports: tries only the registered addresses', async () => {
    const json = await (await GET_PORTS(new Request(URL_BASE), ctx('3'))).json();
    expect(m.checkPortList).toHaveBeenCalledWith('10.0.0.1', [{ port: 443, label: '', exposure: 'internal' }]);
    expect(json.servers).toEqual([{ id: 9, ports: [{ port: 443, label: '', exposure: 'internal', state: 'open' }] }]);
    expect(m.checkPublicPorts).toHaveBeenCalledWith(APP.url, APP.servers);
    expect(json.publicCheck).toEqual({ status: 'checked', answering: [443] });
  });
});
