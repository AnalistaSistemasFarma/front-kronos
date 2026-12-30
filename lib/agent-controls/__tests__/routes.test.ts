import { createHmac } from 'node:crypto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import contract from './contract.json';

const mocks = vi.hoisted(() => ({ session: vi.fn(), admin: vi.fn(), agent: vi.fn(), saveRule: vi.fn(), saveSettings: vi.fn(), saveReport: vi.fn(), signed: vi.fn(), disableRules: vi.fn(), grants: vi.fn(), rules: vi.fn(), snapshot: vi.fn(), space: vi.fn(), member: vi.fn(), loan: vi.fn(), endLoan: vi.fn(), link: vi.fn(), endLink: vi.fn(), grant: vi.fn(), endGrant: vi.fn(), listed: vi.fn() }));
vi.mock('next-auth', () => ({ getServerSession: mocks.session }));
vi.mock('../../../app/api/auth/[...nextauth]/route', () => ({ authOptions: {} }));
vi.mock('../../prisma', () => ({ prisma: { subprocessUserCompany: { findMany: mocks.grants } } }));
vi.mock('../../access-control', () => ({ checkAdminPrivileges: mocks.admin }));
vi.mock('../../chat/agent-auth', () => ({ authenticateAgent: mocks.agent }));
vi.mock('../grant-store', () => ({
  createGrant: mocks.grant, endGrant: mocks.endGrant,
  readGrants: async () => ({ grants: [], directory: [{ id: 1, kind: 'site', company: 'GSS', code: 'quality', label: 'Quality', sensitive: false }] }),
}));
vi.mock('../link-store', () => ({
  saveLinkCalls: vi.fn(), createLink: mocks.link, endLink: mocks.endLink,
  readLinks: async () => ({ links: [], targets: [{ code: 'other', name: 'Other', areas: [{ id: 'erp', label: 'ERP' }], companies: [] }] }),
}));
vi.mock('../memory-store', () => ({
  readMemory: async () => null, saveMemoryReads: vi.fn(), createSpace: mocks.space, setMember: mocks.member, createLoan: mocks.loan, endLoan: mocks.endLoan,
}));
vi.mock('../store', () => ({
  AgentControlsError: class extends Error {},
  findControls: async (_code: string, companies: number[] | null) => mocks.listed(companies) ?? ({ idAgent: 9, code: 'demo', enabled: true, revision: 4, catalog: contract.catalog }),
  listControls: async () => [],
  listAuthors: async () => ({}),
  listHistory: async () => ({ history: [], blocks: [] }),
  listPeople: async () => [{ email: 'owner@example.com', name: 'Owner' }],
  listRules: mocks.rules,
  disableRules: mocks.disableRules,
  readConnectionSnapshot: mocks.snapshot,
  saveRule: mocks.saveRule,
  saveSettings: mocks.saveSettings,
  saveReport: mocks.saveReport,
  signedControls: mocks.signed,
}));

import { GET, POST } from '../../../app/api/chat/controls/route';
import { GET as agentGet, POST as agentPost } from '../../../app/api/chat/agent/controls/route';

const grant = (url: string, id_company = 8) => ({ companyUser: { id_company }, subprocess: { subprocess_url: url } });
const VIEW = '/process/chat/controls';
const MANAGE = '/process/chat/controls/all';
const post = (body: object) => POST(new Request('http://x/api/chat/controls', { method: 'POST', body: JSON.stringify({ agent: 'demo', revision: 4, ...body }) }));
const allow = { person: 'owner@example.com', target_kind: 'tool', target: 'note_send', company: '*', access: '*', effect: 'allow', reason: 'Prueba' };

beforeEach(() => {
  vi.clearAllMocks();
  mocks.session.mockResolvedValue({ user: { email: 'admin@example.com' } });
  mocks.admin.mockResolvedValue(true);
  mocks.grants.mockResolvedValue([grant(MANAGE)]);
  mocks.listed.mockReturnValue(undefined);
  mocks.rules.mockResolvedValue(contract.rule_sets.mixed.filter((r) => r.id !== 4)); // Rule 4 ends in 2027.
});

describe('/api/chat/controls', () => {
  it('is closed without a session and without the permission', async () => {
    mocks.session.mockResolvedValueOnce(null);
    expect((await GET(new Request('http://x/api/chat/controls'))).status).toBe(401);
    mocks.grants.mockResolvedValue([]);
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
    expect((await post({ ...settings, turnsPerDay: 5001 })).status).toBe(400);
    expect((await post({ ...settings, turnsPerDay: 5000 })).status).toBe(200);
  });

  it('shows the connections of other agents only to who may change the controls', async () => {
    const view = () => GET(new Request('http://x/api/chat/controls?view=connections'));
    mocks.snapshot.mockResolvedValue({ takenAt: 'x', agents: [] });
    expect(await (await view()).json()).toEqual({ snapshot: { takenAt: 'x', agents: [] } });
    mocks.grants.mockResolvedValue([grant(VIEW)]);
    mocks.snapshot.mockClear();
    expect((await view()).status).toBe(403);
    expect(mocks.snapshot).not.toHaveBeenCalled();
  });

  it('answers a test with the shared engine and saves nothing', async () => {
    const res = await post({ action: 'test', person: 'owner@example.com', tool: 'erp_query', company: 'OLP' });
    expect(await res.json()).toEqual({ answer: { effect: 'confirm', rule: 'control:2' }, enabled: true });
  });
});

describe('who may change the controls', () => {
  const page = () => GET(new Request('http://x/api/chat/controls'));

  it('gives nothing to an administrator without a permission', async () => {
    mocks.grants.mockResolvedValue([]);
    expect((await page()).status).toBe(403);
  });

  it('needs the administrator role besides the permission', async () => {
    expect(await (await page()).json()).toMatchObject({ canManage: true });
    mocks.admin.mockResolvedValue(false);
    expect((await page()).status).toBe(403);
    mocks.grants.mockResolvedValue([grant(MANAGE), grant(VIEW, 3)]);
    expect(await (await page()).json()).toMatchObject({ canManage: false });
  });
});

describe('the permission that only looks', () => {
  beforeEach(() => {
    // An administrator with this permission only looks too.
    mocks.grants.mockResolvedValue([grant(VIEW), grant(VIEW)]);
  });

  it('sees the agents of its companies and may test', async () => {
    const res = await GET(new Request('http://x/api/chat/controls?agent=demo'));
    expect(await res.json()).toMatchObject({ canManage: false, people: [] });
    expect(mocks.listed).toHaveBeenCalledWith([8]);
    expect((await post({ action: 'test', person: 'owner@example.com', tool: 'mail_read' })).status).toBe(200);
  });

  it.each([
    { action: 'settings', enabled: false, turnsPerDay: 1, deciderEnabled: true },
    { action: 'switch', target_kind: 'all', target: '*', company: 'GSS', on: false },
    { action: 'switch', target_kind: 'all', target: '*', company: 'GSS', on: true, confirmed: true },
    { action: 'rule', rule: allow, confirmed: true },
    { action: 'disable', id: 1, confirmed: true },
    { action: 'memory-space', name: 'Team', kind: 'team' },
    { action: 'memory-member', space: 'team', access: 'read', confirmed: true },
    { action: 'memory-loan-end', id: 1 },
    { action: 'link-add', to: 'other', areas: ['erp'], companies: [], mode: 'query', maxPerDay: 1, reason: 'x', confirmed: true },
    { action: 'link-end', id: 1 },
    { action: 'grant-add', resource: 1, access: 'read', reason: 'x', confirmed: true },
    { action: 'grant-end', id: 1 },
    { action: 'other' },
  ])('changes nothing: $action', async (body) => {
    expect((await post(body)).status).toBe(403);
    for (const write of [mocks.saveRule, mocks.saveSettings, mocks.disableRules, mocks.space, mocks.member, mocks.endLoan, mocks.link, mocks.endLink, mocks.grant, mocks.endGrant]) expect(write).not.toHaveBeenCalled();
  });
});

describe('switches', () => {
  const flip = (body: object) => post({ action: 'switch', target_kind: 'group', target: 'erp', company: 'OLP', ...body });
  const revoked = { id: 40, person: '*', target_kind: 'group', target: 'erp', company: 'OLP', access: '*', effect: 'deny', ends_at: null };

  it('revokes at once, with a rule for everybody', async () => {
    expect((await flip({ on: false })).status).toBe(200);
    expect(mocks.saveRule).toHaveBeenCalledWith(9, 4, expect.objectContaining({ person: '*', effect: 'deny', access: '*', company: 'OLP' }), null, 'admin@example.com');
  });

  it('ignores what the browser says about person, effect or reason', async () => {
    await flip({ on: false, person: 'owner@example.com', effect: 'allow', access: 'read' });
    expect(mocks.saveRule).toHaveBeenCalledWith(9, 4, expect.objectContaining({ person: '*', effect: 'deny', access: '*' }), null, 'admin@example.com');
  });

  it('restores only after a confirmation and only its own rules', async () => {
    mocks.rules.mockResolvedValue([revoked, { ...revoked, id: 41 }, { ...revoked, id: 42, company: 'GSS' }]);
    const first = await flip({ on: true });
    expect(first.status).toBe(409);
    expect(await first.json()).toMatchObject({ needsConfirmation: true });
    expect(mocks.disableRules).not.toHaveBeenCalled();
    expect((await flip({ on: true, confirmed: true })).status).toBe(200);
    expect(mocks.disableRules.mock.calls[0][2].map((r: { id: number }) => r.id)).toEqual([40, 41]);
    expect(mocks.saveRule).not.toHaveBeenCalled(); // Restoring never writes a permission.
  });

  it('cannot restore what a wider rule or the base policy denies', async () => {
    mocks.rules.mockResolvedValue([{ ...revoked, id: 50, target_kind: 'all', target: '*' }]);
    const res = await flip({ on: true, confirmed: true });
    expect(res.status).toBe(409);
    expect((await res.json()).error).toContain('regla 50');
    expect((await post({ action: 'switch', target_kind: 'tool', target: 'shell', company: '*', on: true, confirmed: true })).status).toBe(400);
    expect((await flip({ company: 'OTHER', on: false })).status).toBe(400);
    expect((await flip({ on: 'yes' })).status).toBe(400);
    expect(mocks.disableRules).not.toHaveBeenCalled();
  });

  it('asks before retiring a restriction by hand', async () => {
    expect((await post({ action: 'disable', id: 1 })).status).toBe(409);
    expect((await post({ action: 'disable', id: 1, confirmed: true })).status).toBe(200);
    expect((await post({ action: 'disable', id: 999, confirmed: true })).status).toBe(404);
  });

  it('asks before replacing a restriction', async () => {
    const weaker = { ...allow, person: '*', target: 'mail_save', effect: 'confirm' };
    expect((await post({ action: 'rule', rule: weaker, replaces: 1 })).status).toBe(409);
    expect((await post({ action: 'rule', rule: weaker, replaces: 1, confirmed: true })).status).toBe(200);
  });
});

describe('shared memory', () => {
  const loan = { action: 'memory-loan', borrower: 'other', topics: ['cierre'], access: 'read', reason: 'Prueba', endsAt: new Date(Date.now() + 86_400_000).toISOString() };

  it('asks before opening memory and closes it at once', async () => {
    expect((await post(loan)).status).toBe(409);
    expect((await post({ action: 'memory-member', space: 'team', access: 'write' })).status).toBe(409);
    expect(mocks.loan).not.toHaveBeenCalled();
    expect((await post({ ...loan, confirmed: true })).status).toBe(200);
    expect(mocks.loan).toHaveBeenCalledWith(9, expect.objectContaining({ owner: 'demo', borrower: 'other' }), 'admin@example.com');
    expect((await post({ action: 'memory-member', space: 'team', access: null })).status).toBe(200);
    expect((await post({ action: 'memory-loan-end', id: 3 })).status).toBe(200);
    expect(mocks.endLoan).toHaveBeenCalledWith(9, 3, 'admin@example.com');
  });

  it('refuses a loan to itself, without topics or without an end', async () => {
    for (const bad of [{ borrower: 'demo' }, { topics: [] }, { endsAt: null }]) expect((await post({ ...loan, ...bad, confirmed: true })).status).toBe(400);
    expect((await post({ action: 'memory-other' })).status).toBe(400);
  });
});

describe('resources', () => {
  const grant = { action: 'grant-add', resource: 1, access: 'read', reason: 'Prueba' };
  it('opens nothing over the ceiling of the agent', async () => {
    expect((await post({ ...grant, confirmed: true })).status).toBe(400); // This catalog has no ceiling.
    const grantable = [{ kind: 'site', companies: { GSS: 'server' }, access: ['read'], folders: { GSS: true } }];
    mocks.listed.mockReturnValue({ idAgent: 9, code: 'demo', enabled: true, revision: 4, catalog: { ...contract.catalog, grantable } });
    expect((await post(grant)).status).toBe(409);
    expect((await post({ ...grant, access: 'write', confirmed: true })).status).toBe(400);
    expect(mocks.grant).not.toHaveBeenCalled();
    expect((await post({ ...grant, confirmed: true })).status).toBe(200);
    expect(mocks.grant).toHaveBeenCalledWith(9, expect.objectContaining({ access: 'read' }), 'admin@example.com');
    expect((await post({ action: 'grant-end', id: 7 })).status).toBe(200);
  });
});

describe('links between agents', () => {
  const link = { action: 'link-add', to: 'other', areas: ['erp'], companies: [], mode: 'query', maxPerDay: 5, reason: 'Prueba', endsAt: new Date(Date.now() + 86_400_000).toISOString() };
  it('asks before opening and closes at once', async () => {
    expect((await post(link)).status).toBe(409);
    expect(mocks.link).not.toHaveBeenCalled();
    expect((await post({ ...link, areas: ['mail'], confirmed: true })).status).toBe(400);
    expect((await post({ ...link, confirmed: true })).status).toBe(200);
    expect(mocks.link).toHaveBeenCalledWith(9, expect.objectContaining({ to: 'other', mode: 'query' }), 'admin@example.com');
    expect((await post({ action: 'link-end', id: 4 })).status).toBe(200);
    expect(mocks.endLink).toHaveBeenCalledWith(9, 4, 'admin@example.com');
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
