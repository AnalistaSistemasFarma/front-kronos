import { createHmac } from 'node:crypto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import contract from './contract.json';

const mocks = vi.hoisted(() => ({ session: vi.fn(), admin: vi.fn(), agent: vi.fn(), saveRule: vi.fn(), saveSettings: vi.fn(), saveReport: vi.fn(), signed: vi.fn() }));
vi.mock('next-auth', () => ({ getServerSession: mocks.session }));
vi.mock('../../../app/api/auth/[...nextauth]/route', () => ({ authOptions: {} }));
vi.mock('../../prisma', () => ({ prisma: {} }));
vi.mock('../../access-control', () => ({ checkAdminPrivileges: mocks.admin }));
vi.mock('../../chat/agent-auth', () => ({ authenticateAgent: mocks.agent }));
vi.mock('../store', () => ({
  AgentControlsError: class extends Error {},
  findControls: async () => ({ idAgent: 9, code: 'demo', enabled: true, revision: 4, catalog: contract.catalog }),
  listControls: async () => [],
  listHistory: async () => ({ history: [], blocks: [] }),
  listPeople: async () => [{ email: 'owner@example.com', name: 'Owner' }],
  listRules: async () => contract.rule_sets.mixed.filter((r) => r.id !== 4), // Rule 4 ends in 2027.
  disableRule: vi.fn(),
  saveRule: mocks.saveRule,
  saveSettings: mocks.saveSettings,
  saveReport: mocks.saveReport,
  signedControls: mocks.signed,
}));

import { GET, POST } from '../../../app/api/chat/controls/route';
import { GET as agentGet, POST as agentPost } from '../../../app/api/chat/agent/controls/route';

const post = (body: object) => POST(new Request('http://x/api/chat/controls', { method: 'POST', body: JSON.stringify({ agent: 'demo', revision: 4, ...body }) }));
const allow = { person: 'owner@example.com', target_kind: 'tool', target: 'note_send', company: '*', access: '*', effect: 'allow', reason: 'Prueba' };

beforeEach(() => {
  vi.clearAllMocks();
  mocks.session.mockResolvedValue({ user: { email: 'admin@example.com' } });
  mocks.admin.mockResolvedValue(true);
});

describe('/api/chat/controls', () => {
  it('is closed without a session and for people who are not administrators', async () => {
    mocks.session.mockResolvedValueOnce(null);
    expect((await GET(new Request('http://x/api/chat/controls'))).status).toBe(401);
    mocks.admin.mockResolvedValue(false);
    expect((await GET(new Request('http://x/api/chat/controls'))).status).toBe(403);
    expect((await post({ action: 'rule', rule: allow, confirmed: true })).status).toBe(403);
    expect(mocks.saveRule).not.toHaveBeenCalled();
  });

  it('asks twice before a new permission', async () => {
    const first = await post({ action: 'rule', rule: allow });
    expect(first.status).toBe(409);
    expect(await first.json()).toMatchObject({ needsConfirmation: true });
    expect(mocks.saveRule).not.toHaveBeenCalled();
    expect((await post({ action: 'rule', rule: allow, confirmed: true })).status).toBe(200);
    expect(mocks.saveRule).toHaveBeenCalledWith(9, 4, expect.objectContaining({ effect: 'allow' }), null, 'admin@example.com');
  });

  it('saves a restriction at once and rejects an unknown person', async () => {
    expect((await post({ action: 'rule', rule: { ...allow, person: '*', effect: 'deny' } })).status).toBe(200);
    expect((await post({ action: 'rule', rule: { ...allow, person: 'nobody@example.com', effect: 'deny' } })).status).toBe(400);
    expect(mocks.saveRule).toHaveBeenCalledTimes(1);
  });

  it('keeps the daily cap under the ceiling', async () => {
    const settings = { action: 'settings', enabled: true, deciderEnabled: false };
    expect((await post({ ...settings, turnsPerDay: 101 })).status).toBe(400);
    expect((await post({ ...settings, turnsPerDay: 50 })).status).toBe(200);
  });

  it('answers a test with the shared engine and saves nothing', async () => {
    const res = await post({ action: 'test', person: 'owner@example.com', tool: 'erp_query', company: 'OLP' });
    expect(await res.json()).toEqual({ answer: { effect: 'confirm', rule: 'control:2' }, enabled: true });
  });
});

describe('/api/chat/agent/controls', () => {
  const request = (init?: RequestInit) => new Request('http://x/api/chat/agent/controls', { headers: { authorization: 'Bearer key-of-the-agent' }, ...init }) as never;

  it('needs the key of an agent', async () => {
    mocks.agent.mockResolvedValue(null);
    expect((await agentGet(request())).status).toBe(401);
    expect((await agentPost(request({ method: 'POST', body: '{}' }))).status).toBe(401);
  });

  it('signs with the key of the agent and refuses a bad report', async () => {
    mocks.agent.mockResolvedValue({ idAgent: 9, code: 'demo' });
    mocks.signed.mockImplementation(async (code: string, key: string) => ({ payload: code, signature: createHmac('sha256', key).update(code).digest('hex') }));
    const body = await (await agentGet(request())).json();
    expect(body.signature).toBe(createHmac('sha256', 'key-of-the-agent').update('demo').digest('hex'));
    expect((await agentPost(request({ method: 'POST', body: '{"appliedRevision":1}' }))).status).toBe(400);
    expect(mocks.saveReport).not.toHaveBeenCalled();
  });
});
