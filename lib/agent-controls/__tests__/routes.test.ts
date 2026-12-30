import { createHmac } from 'node:crypto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import contract from './contract.json';

const mocks = vi.hoisted(() => ({ session: vi.fn(), admin: vi.fn(), agent: vi.fn(), saveRule: vi.fn(), saveSettings: vi.fn(), saveReport: vi.fn(), signed: vi.fn(), disableRules: vi.fn(), grants: vi.fn(), rules: vi.fn(), snapshot: vi.fn(), space: vi.fn(), member: vi.fn(), loan: vi.fn(), endLoan: vi.fn(), link: vi.fn(), endLink: vi.fn(), grant: vi.fn(), endGrant: vi.fn(), listed: vi.fn(), visible: vi.fn(), memory: vi.fn(), links: vi.fn(), resources: vi.fn(), history: vi.fn(), authors: vi.fn() }));
vi.mock('next-auth', () => ({ getServerSession: mocks.session }));
vi.mock('../../../app/api/auth/[...nextauth]/route', () => ({ authOptions: {} }));
vi.mock('../../prisma', () => ({ prisma: { subprocessUserCompany: { findMany: mocks.grants } } }));
vi.mock('../../access-control', () => ({ checkAdminPrivileges: mocks.admin }));
vi.mock('../../chat/agent-auth', () => ({ authenticateAgent: mocks.agent }));
vi.mock('../grant-store', () => ({
  createGrant: mocks.grant, endGrant: mocks.endGrant,
  readGrants: mocks.resources,
}));
vi.mock('../link-store', () => ({
  saveLinkCalls: vi.fn(), createLink: mocks.link, endLink: mocks.endLink,
  readLinks: mocks.links,
}));
vi.mock('../memory-store', () => ({
  readMemory: mocks.memory, saveMemoryReads: vi.fn(), createSpace: mocks.space, setMember: mocks.member, createLoan: mocks.loan, endLoan: mocks.endLoan,
}));
vi.mock('../store', () => ({
  AgentControlsError: class extends Error {},
  findControls: async (_code: string, companies: number[] | null) => mocks.listed(companies) ?? ({ idAgent: 9, code: 'demo', enabled: true, revision: 4, catalog: contract.catalog }),
  listControls: mocks.visible,
  listAuthors: mocks.authors,
  listHistory: mocks.history,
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
import { evaluate } from '../engine';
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
  mocks.visible.mockResolvedValue([]);
  mocks.memory.mockResolvedValue(null);
  mocks.links.mockResolvedValue({ links: [], targets: [{ code: 'other', name: 'Other', areas: [{ id: 'erp', label: 'ERP' }], companies: [] }] });
  mocks.resources.mockResolvedValue({ grants: [], directory: [{ id: 1, kind: 'site', company: 'GSS', code: 'quality', label: 'Quality', sensitive: false }] });
  mocks.history.mockResolvedValue({ history: [], blocks: [] });
  mocks.authors.mockResolvedValue({});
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

describe('an inactive user', () => {
  it('neither looks nor changes', async () => {
    // The mock answers like the database: the rows of this user appear only without the filter.
    mocks.grants.mockImplementation(async ({ where }) => (where.companyUser.user.isActive === true ? [] : [grant(MANAGE), grant(VIEW)]));
    expect((await GET(new Request('http://x/api/chat/controls'))).status).toBe(403);
    expect((await post({ action: 'grant-end', id: 1 })).status).toBe(403);
    expect(mocks.endGrant).not.toHaveBeenCalled();
  });
});

describe('what the viewer gets', () => {
  const ends = '2027-06-01T00:00:00Z';
  const base = { topics: ['cierre'], access: 'read', reason: 'Lo pidió owner@example.com', endsAt: ends, createdBy: 'admin@example.com' };
  const connections = [{ company: 'GSS', kind: 'mailbox', name: 'box@example.com', access: 'read', limited_by: 'server' }];
  const grantable = [{ kind: 'mailbox', companies: { GSS: 'server' }, access: ['read'], folders: {}, domains: { GSS: 'secret-domain.test' } }];
  const page = async () => (await GET(new Request('http://x/api/chat/controls?agent=demo'))).json();

  beforeEach(() => {
    mocks.listed.mockReturnValue({ idAgent: 9, code: 'demo', enabled: true, revision: 4, updatedBy: 'admin@example.com', catalog: { ...contract.catalog, connections, grantable } });
    mocks.visible.mockResolvedValue([{ code: 'demo' }, { code: 'near' }]);
    mocks.authors.mockResolvedValue({ 'admin@example.com': { name: 'Admin', avatarUrl: null, kind: 'person' } });
    const member = (agent: string, name: string) => ({ agent, name, access: 'read' });
    mocks.memory.mockResolvedValue({
      spaces: [
        { code: 'shared', name: 'Shared', kind: 'team', members: [member('near', 'Near'), member('far', 'Far Secret')] },
        { code: 'hidden', name: 'Hidden Secret', kind: 'team', members: [member('far', 'Far Secret')] },
      ],
      loans: [{ ...base, id: 1, owner: 'demo', ownerName: 'Demo', borrower: 'far', borrowerName: 'Far Secret' }, { ...base, id: 2, owner: 'near', ownerName: 'Near', borrower: 'demo', borrowerName: 'Demo' }],
      reads: [{ day: '2026-12-01', place: 'agent:far', reads: 1 }, { day: '2026-12-01', place: 'agent:near', reads: 1 }, { day: '2026-12-01', place: 'space:hidden', reads: 1 }],
      agents: [{ code: 'near', name: 'Near' }, { code: 'far', name: 'Far Secret' }],
    });
    mocks.links.mockResolvedValue({
      links: [{ ...base, id: 3, from: 'demo', fromName: 'Demo', to: 'far', toName: 'Far Secret', areas: ['erp'], companies: [], mode: 'query', maxPerDay: 5, answered: 0, refused: 0 }],
      targets: [{ code: 'far', name: 'Far Secret', areas: [], companies: [] }],
    });
    mocks.resources.mockResolvedValue({ grants: [{ ...base, id: 4, kind: 'mailbox', company: 'GSS', code: 'box@example.com', label: 'box@example.com' }], directory: [{ id: 1, label: 'Directory Secret' }] });
    mocks.history.mockResolvedValue({
      history: [
        { id: 1, action: 'memory-loan', before: null, after: { ...base, owner: 'demo', borrower: 'far' }, changed_by: 'admin@example.com' },
        { id: 2, action: 'memory-space', before: null, after: { code: 'hidden', name: 'Hidden Secret' }, changed_by: 'admin@example.com' },
        { id: 3, action: 'memory-member', before: { space: 'hidden', access: 'read' }, after: { space: 'shared', access: 'read' }, changed_by: 'admin@example.com' },
        { id: 4, action: 'link-added', before: null, after: { ...base, to: 'far', areas: ['erp'] }, changed_by: 'admin@example.com' },
        { id: 5, action: 'rule-added', before: null, after: { person: 'owner@example.com' }, changed_by: 'admin@example.com' },
      ],
      blocks: [{ person: 'stranger@example.com', tool: 'erp_query' }],
    });
  });

  it('has no e-mail, connection, link target, directory or agent of another company', async () => {
    mocks.grants.mockResolvedValue([grant(VIEW)]);
    const data = await page();
    const text = JSON.stringify(data);
    for (const secret of ['@', 'far', 'Secret', 'secret-domain', 'hidden']) expect(text).not.toContain(secret);
    expect(data.agent.catalog).not.toHaveProperty('connections');
    expect(data.links.targets).toEqual([]);
    expect(data.resources.directory).toEqual([]);
    expect(data.memory.spaces).toEqual([{ code: 'shared', name: 'Shared', kind: 'team', members: [{ agent: 'near', name: 'Near', access: 'read' }] }]);
    expect(data.memory.reads.map((r: { place: string }) => r.place)).toEqual(['agent:near']);
    expect(data.memory.agents).toEqual([{ code: 'near', name: 'Near' }]);
    // What is left still explains the state of the agent.
    expect(data.memory.loans[0]).toMatchObject({ owner: 'demo', borrowerName: 'Otro agente', createdBy: 'Admin' });
    expect(data.links.links[0]).toMatchObject({ from: 'demo', toName: 'Otro agente' });
    expect(data.history[2]).toMatchObject({ before: { space: 'otro espacio' }, after: { space: 'shared' } });
    expect(data.authors[data.history[0].changed_by].name).toBe('Admin');
  });

  it('keeps the base rules readable: same person, same words, same answer', async () => {
    mocks.grants.mockResolvedValue([grant(VIEW)]);
    const { agent, rules, history } = await page();
    const alias = agent.catalog.rules.find((r: { id: string }) => r.id === 'owner-erp').persons[0];
    expect(alias).toMatch(/^persona autorizada \d$/);
    expect(rules.find((r: { id: number }) => r.id === 2).person).toBe(alias);
    expect(history[4].after.person).toBe(alias);
    expect(evaluate(agent.catalog, rules, { person: alias, tool: 'erp_query', company: 'OLP' })).toEqual({ effect: 'confirm', rule: 'control:2' });
    const res = await post({ action: 'test', person: alias, tool: 'erp_query', company: 'OLP' });
    expect((await res.json()).answer).toEqual({ effect: 'confirm', rule: 'control:2' });
  });

  it('takes nothing away from who may change the controls', async () => {
    const data = await page();
    expect(data).toMatchObject({ canManage: true, agent: { catalog: { connections } }, links: { targets: [{ code: 'far' }] }, resources: { directory: [{ id: 1 }] } });
    expect(data.memory.spaces).toHaveLength(2);
    expect(data.agent.catalog.rules[0].persons).toEqual(['owner@example.com']);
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

  describe('a report that the database would refuse', () => {
    const report = { appliedRevision: 4, usage: {}, catalog: contract.catalog, blocks: [], memoryReads: [], linkCalls: [] };
    const block = { day: '2026-12-30', person: 'a', tool: 'b', company: 'c', rule: 'd', attempts: 1 };
    const read = { day: '2026-12-30', place: 'agent:x', reads: 1 };
    const call = { day: '2026-12-30', link: 1, answered: 0, refused: 0 };
    const send = (body: object, headers = {}) => agentPost(request({ method: 'POST', body: JSON.stringify(body), headers: { authorization: 'Bearer k', ...headers } }));
    beforeEach(() => mocks.agent.mockResolvedValue({ idAgent: 9, code: 'demo' }));

    it('accepts a normal one', async () => {
      expect((await send({ ...report, blocks: [block], memoryReads: [read], linkCalls: [call] })).status).toBe(200);
      expect(mocks.saveReport).toHaveBeenCalledTimes(1);
    });

    it.each([
      ['a day that does not exist', { blocks: [{ ...block, day: '2026-02-30' }] }],
      ['a month that does not exist', { memoryReads: [{ ...read, day: '2026-13-01' }] }],
      ['a year before the calendar of the database', { linkCalls: [{ ...call, day: '0000-01-01' }] }],
      ['a revision over int32', { appliedRevision: 2 ** 31 }],
      ['attempts over int32', { blocks: [{ ...block, attempts: 2 ** 31 }] }],
      ['reads over int32', { memoryReads: [{ ...read, reads: 2 ** 31 }] }],
      ['calls over int32', { linkCalls: [{ ...call, answered: 2 ** 31 }] }],
      ['too many rows', { blocks: Array.from({ length: 1001 }, () => block) }],
    ])('answers 400 to %s', async (_name, wrong) => {
      expect((await send({ ...report, ...wrong })).status).toBe(400);
      expect(mocks.saveReport).not.toHaveBeenCalled();
    });

    it('answers 413 to a body over 512 KB, with or without its length', async () => {
      expect((await send(report, { 'content-length': String(512 * 1024 + 1) })).status).toBe(413);
      expect((await send({ ...report, filler: 'x'.repeat(512 * 1024) })).status).toBe(413);
      expect(mocks.saveReport).not.toHaveBeenCalled();
    });
  });
});
