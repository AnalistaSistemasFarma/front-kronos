import { beforeEach, describe, expect, it, vi } from 'vitest';

/*
 * Conversations of retired agents (agent.is_active = 0): their owner reads them and nobody
 * writes in them. A revoked permission still closes everything.
 */
const session = vi.hoisted(() => vi.fn());
const db = vi.hoisted(() => ({
  user: { findUnique: vi.fn() },
  agent: { findMany: vi.fn() },
  subprocessUserCompany: { findMany: vi.fn() },
  chatAgentStatus: { findMany: vi.fn() },
  chatConversation: { findUnique: vi.fn(), findFirst: vi.fn(), create: vi.fn() },
}));

vi.mock('server-only', () => ({}));
vi.mock('next-auth', () => ({ getServerSession: session }));
vi.mock('../../../app/api/auth/[...nextauth]/route', () => ({ authOptions: {} }));
vi.mock('../../prisma', () => ({ prisma: db }));
vi.mock('../people', () => ({ assertPeopleAccess: vi.fn(), visiblePeopleConversationIds: vi.fn(async () => []) }));
vi.mock('../groups', () => ({ assertGroupAccess: vi.fn() }));
vi.mock('../projects', () => ({ assertProjectConversationAccess: vi.fn() }));

import { assertConversationOwnership, assertRetiredConversationRead, getChatAccess, invalidateChatAccessCache, isRetiredAgentFor } from '../access';
import { conversationScopeFor } from '../conversations';
import { RETIRED_AGENT_MESSAGE, guardConversation, guardConversationForReading } from '../http';

const GSS = { id_company: 8, company: 'GSS' };
const agent = (id: number, active: boolean) => ({
  id_agent: id, code: `a${id}`, display_name: `Agent ${id}`, handle: null, avatar_url: null, avatar_updated_at: null, description: null,
  sort_order: id, is_active: active, id_subprocess: 100 + id, companies: [{ id_company: 8, is_primary: true, company: GSS }],
});
const grant = (idSubprocess: number, url = '/x') => ({ id_subprocess: idSubprocess, subprocess: { subprocess_url: url }, companyUser: { company: GSS } });
const MODULE = grant(1, '/process/chat');

/** Agent 1 is active, agent 2 is retired. Thread 10 is with agent 1 and thread 20 with agent 2; both belong to Ana. */
function setUp(grants = [MODULE, grant(101), grant(102)]) {
  db.agent.findMany.mockResolvedValue([agent(1, true), agent(2, false)]);
  db.subprocessUserCompany.findMany.mockResolvedValue(grants);
}

beforeEach(() => {
  vi.clearAllMocks();
  invalidateChatAccessCache();
  session.mockResolvedValue({ user: { email: 'ana@gsslatam.com' } });
  db.user.findUnique.mockResolvedValue({ id: 'u1', email: 'ana@gsslatam.com', isActive: true });
  db.chatAgentStatus.findMany.mockResolvedValue([]);
  db.chatConversation.findUnique.mockResolvedValue({ kind: 'direct' });
  db.chatConversation.findFirst.mockImplementation(async ({ where }: { where: { id: number; kind: string; user: { email: string } } }) =>
    where.kind === 'direct' && where.user.email === 'ana@gsslatam.com' && [10, 20].includes(where.id) ? { id: where.id, id_agent: where.id / 10 } : null);
  setUp();
});

const status = (guard: Awaited<ReturnType<typeof guardConversation>>) => ('response' in guard ? guard.response.status : 200);

describe('retired agents in the access of a person', () => {
  it('keeps them apart from the agents that can be used', async () => {
    const access = await getChatAccess('ana@gsslatam.com');
    expect(access.agents.map((a) => a.idAgent)).toEqual([1]);
    expect(access.retiredAgents.map((a) => a.idAgent)).toEqual([2]);
    expect(access.retiredAgents[0].projectsEnabled).toBe(false);
  });

  it('needs the permission of that agent', async () => {
    setUp([MODULE, grant(101)]);
    expect((await getChatAccess('ana@gsslatam.com')).retiredAgents).toEqual([]);
    expect(await isRetiredAgentFor('ana@gsslatam.com', 2)).toBe(false);
  });

  it('needs the chat module', async () => {
    setUp([grant(101), grant(102)]);
    expect(await isRetiredAgentFor('ana@gsslatam.com', 2)).toBe(false);
  });
});

describe('gates', () => {
  it('the owner reads the thread and it is marked as retired', async () => {
    expect(await guardConversationForReading('20')).toMatchObject({ kind: 'direct', conversationId: 20, idAgent: 2, retired: true });
  });

  it('the strict gate refuses with a reason: nothing is written there', async () => {
    const guard = await guardConversation('20');
    expect(status(guard)).toBe(403);
    expect('response' in guard && (await guard.response.json()).error).toBe(RETIRED_AGENT_MESSAGE);
    expect(await assertConversationOwnership('ana@gsslatam.com', 20)).toBeNull();
  });

  it('an active agent does not change', async () => {
    expect(await guardConversation('10')).toMatchObject({ kind: 'direct', conversationId: 10, idAgent: 1 });
    const reading = await guardConversationForReading('10');
    expect(reading).toMatchObject({ kind: 'direct', conversationId: 10 });
    expect('retired' in reading).toBe(false);
    expect(await assertRetiredConversationRead('ana@gsslatam.com', 10)).toBeNull();
  });

  it('another person learns nothing: 404 in both gates', async () => {
    session.mockResolvedValue({ user: { email: 'eva@gsslatam.com' } });
    db.user.findUnique.mockResolvedValue({ id: 'u2', email: 'eva@gsslatam.com', isActive: true });
    expect(status(await guardConversationForReading('20'))).toBe(404);
    expect(status(await guardConversation('20'))).toBe(404);
  });

  it('a revoked permission closes the old thread', async () => {
    setUp([MODULE, grant(101)]);
    expect(status(await guardConversationForReading('20'))).toBe(404);
  });

  it('without a session or with a wrong id', async () => {
    session.mockResolvedValueOnce(null);
    expect(status(await guardConversationForReading('20'))).toBe(401);
    expect(status(await guardConversationForReading('abc'))).toBe(400);
  });
});

describe('inbox and search', () => {
  it('reach the threads of both kinds of agents', async () => {
    const scope = await conversationScopeFor('u1', 'ana@gsslatam.com');
    expect(scope?.[0]).toEqual({ kind: 'direct', id_user: 'u1', id_agent: { in: [1, 2] } });
  });
});
