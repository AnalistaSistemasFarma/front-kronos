import { createHmac } from 'node:crypto';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ session: vi.fn(), access: vi.fn(), agent: vi.fn(), add: vi.fn(), end: vi.fn(), profile: vi.fn(), proposal: vi.fn(), owner: vi.fn(), signed: vi.fn() }));
const RULE = { id: 1, scope: 'global', key: '*', person: null, target_kind: 'function', target: 'sap.read', company: '*', effect: 'deny', ends_at: null, reason: 'x', created_by: 'a@b.co', created_at: 'x' };
vi.mock('next-auth', () => ({ getServerSession: mocks.session }));
vi.mock('../../../app/api/auth/[...nextauth]/route', () => ({ authOptions: {} }));
vi.mock('../../prisma', () => ({ prisma: {} }));
vi.mock('../../agent-controls/access', () => ({ getAgentControlsAccess: mocks.access }));
vi.mock('../../agent-controls/store', () => ({ listAuthors: async () => ({}) }));
vi.mock('../../chat/agent-auth', () => ({ authenticateAgent: mocks.agent }));
vi.mock('../store', () => ({
  AccessError: class extends Error {},
  listAccessAgents: async () => [{ id: 3, agent: 'demo', name: 'Demo', owner: 'o@b.co', users: [], companies: ['GSS'], template: null },
    { id: 4, agent: 'orphan', name: 'Orphan', owner: null, proposedOwner: 'p@b.co', users: [], companies: ['GSS'], template: null }],
  listAccessRules: async () => [RULE, { ...RULE, id: 2, effect: 'allow' }],
  listAccessExtras: async () => ({ proposals: [{ id: 9, agent: 'demo', fn: 'mail.read', company: '*', detail: 'x', source: 'x' }], history: [] }),
  addAccessRule: mocks.add, endAccessRule: mocks.end, saveAccessProfile: mocks.profile, decideProposal: mocks.proposal, confirmOwner: mocks.owner, signedAccess: mocks.signed,
}));

import { GET, POST } from '../../../app/api/chat/controls/all/route';
import { GET as agentGet } from '../../../app/api/chat/agent/access/route';

const post = (body: object) => POST(new Request('http://x/api/chat/controls/all', { method: 'POST', body: JSON.stringify(body) }));
const add = { action: 'rule-add', scope: 'agent', key: 'demo', target_kind: 'function', target: 'sap.read', company: '*', effect: 'allow', reason: 'Prueba' };

beforeEach(() => {
  vi.clearAllMocks();
  mocks.session.mockResolvedValue({ user: { email: 'admin@example.com' } });
  mocks.access.mockResolvedValue({ canManage: true, companyIds: null });
});

describe('/api/chat/controls/all', () => {
  it('is only for administrators', async () => {
    mocks.session.mockResolvedValueOnce(null);
    expect((await GET()).status).toBe(401);
    for (const access of [null, { canManage: false, companyIds: [8] }]) {
      mocks.access.mockResolvedValue(access);
      expect((await GET()).status).toBe(403);
      for (const body of [{ ...add, confirmed: true }, { action: 'rule-end', id: 1, confirmed: true }, { action: 'proposal', id: 9, accept: true, confirmed: true }]) expect((await post(body)).status).toBe(403);
    }
    for (const write of [mocks.add, mocks.end, mocks.proposal]) expect(write).not.toHaveBeenCalled();
  });

  it('asks before anything that can give access', async () => {
    for (const body of [add, { action: 'rule-end', id: 1 }, { action: 'profile', agent: 'demo', template: 'it', runtime: 'unknown' }, { action: 'proposal', id: 9, accept: true }]) {
      expect((await post(body)).status).toBe(409);
      expect((await post({ ...body, confirmed: true })).status).toBe(200);
    }
    expect((await post({ ...add, effect: 'deny' })).status).toBe(200);
    expect((await post({ action: 'rule-end', id: 2 })).status).toBe(200);
    expect((await post({ action: 'proposal', id: 9, accept: false })).status).toBe(200);
  });

  it('confirms a proposed owner only when there is none', async () => {
    expect((await post({ action: 'owner', agent: 'orphan' })).status).toBe(409);
    expect((await post({ action: 'owner', agent: 'orphan', confirmed: true })).status).toBe(200);
    expect((await post({ action: 'owner', agent: 'demo', confirmed: true })).status).toBe(404);
    expect(mocks.owner).toHaveBeenCalledTimes(1);
  });

  it('refuses what does not exist', async () => {
    for (const [body, status] of [[{ ...add, key: 'other' }, 400], [{ ...add, target: 'x' }, 400], [{ action: 'rule-end', id: 99 }, 404], [{ action: 'proposal', id: 1, accept: true }, 404],
      [{ action: 'profile', agent: 'demo', template: 'x', runtime: 'unknown' }, 400], [{ action: 'profile', agent: 'x' }, 404], [{ action: 'other' }, 400]] as const) {
      expect((await post(body)).status).toBe(status);
    }
  });
});

it('gives an agent only its own signed permissions', async () => {
  const request = new Request('http://x/api/chat/agent/access', { headers: { authorization: 'Bearer key-of-the-agent' } }) as never;
  mocks.agent.mockResolvedValue(null);
  expect((await agentGet(request)).status).toBe(401);
  mocks.agent.mockResolvedValue({ idAgent: 3, code: 'demo' });
  mocks.signed.mockImplementation(async (id: number, key: string) => ({ payload: String(id), signature: createHmac('sha256', key).update(String(id)).digest('hex') }));
  expect(await (await agentGet(request)).json()).toEqual({ payload: '3', signature: createHmac('sha256', 'key-of-the-agent').update('3').digest('hex') });
});
