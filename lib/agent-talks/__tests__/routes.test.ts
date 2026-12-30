import { createHmac } from 'node:crypto';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({
  agent: vi.fn(), person: vi.fn(), access: vi.fn(), user: vi.fn(), admin: vi.fn(), create: vi.fn(), claim: vi.fn(), finish: vi.fn(), ack: vi.fn(), result: vi.fn(), late: vi.fn(), current: vi.fn(), told: vi.fn(),
  cards: vi.fn(), decide: vi.fn(), save: vi.fn(), texts: vi.fn(),
}));
vi.mock('../../chat/agent-auth', () => ({ authenticateAgent: m.agent }));
vi.mock('../../chat/person-context', () => ({ personOfTurn: m.person }));
vi.mock('../../chat/access', () => ({ getChatAccess: m.access }));
vi.mock('../turn', () => ({ isCurrentMessage: m.current }));
vi.mock('../../agent-controls/access', () => ({ getAgentControlsAccess: m.admin }));
vi.mock('../../chat/http', async () => {
  const { NextResponse } = await import('next/server');
  const say = (status: number) => (error = 'x') => NextResponse.json({ error }, { status });
  return {
    jsonNoStore: (data: unknown, init?: { status?: number }) => NextResponse.json(data, { status: init?.status ?? 200 }),
    unauthorized: say(401), forbidden: say(403), badRequest: say(400), serverError: say(500), resolveSessionUser: m.user,
  };
});
vi.mock('../store', () => ({
  TalkError: class extends Error { constructor(message: string, readonly status: number) { super(message); } },
  findAgent: async (code: string) => ({ asker: { id: 1, code: 'asker' }, other: { id: 2, code: 'other' }, boss: { id: 3, code: 'boss' } })[code] ?? null,
  activeAgents: async () => [{ id: 1, code: 'asker', name: 'Asker' }, { id: 2, code: 'other', name: 'Other' }, { id: 3, code: 'boss', name: 'Boss' }],
  createQuestion: m.create, claimQuestion: m.claim, finishQuestion: m.finish, acknowledgeQuestion: m.ack, readResult: m.result, lateResults: m.late, markTold: m.told,
  cardsOf: m.cards, decideCard: m.decide, savePermission: m.save, readTexts: m.texts, listPermissions: async () => [], permissionsFrom: async () => [],
  listQuestions: async () => [{ id: 1, topic: 'sales', status: 'answered' }],
}));

import { GET as readAsk, POST as postAsk } from '../../../app/api/chat/agent/talks/route';
import { POST as claim } from '../../../app/api/chat/agent/talks/claim/route';
import { POST as ack } from '../../../app/api/chat/agent/talks/ack/route';
import { POST as answer } from '../../../app/api/chat/agent/talks/answer/route';
import { GET as updates } from '../../../app/api/chat/agent/talks/updates/route';
import { GET as cards, POST as decide } from '../../../app/api/chat/talk-cards/route';
import { GET as audit, POST as manage } from '../../../app/api/chat/talks/route';

const KEY = 'test-key-of-the-agent';
const request = (body?: unknown, query = '') => new Request(`http://test/api${query}`, {
  method: body === undefined ? 'GET' : 'POST', headers: { authorization: `Bearer ${KEY}` }, body: body === undefined ? undefined : JSON.stringify(body),
});
const question = { to: 'other', topic: 'sales', company: 'RYAN', question: 'Open orders?', idConversation: 3, idMessage: 4, idempotencyKey: 'abcdefgh' };
const COMPANIES = [{ idCompany: 1, companyName: 'Laboratorios Ryan' }];
const PERSON = { id: 'u1', name: 'Person', email: 'person@example.com', idProject: null };

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv('AGENT_TALKS', 'on');
  vi.stubEnv('AGENT_TALKS_PROTECTED', 'boss');
  vi.stubEnv('AGENT_TALKS_PEOPLE', 'u1');
  vi.stubEnv('AGENT_TALKS_TEXT_READERS', '');
  vi.stubEnv('AGENT_COMPANIES', 'RYAN,FARMA');
  m.agent.mockResolvedValue({ idAgent: 1, code: 'asker', scope: 'channel' });
  m.person.mockResolvedValue(PERSON);
  m.access.mockResolvedValue({ canUseChat: true, agents: [{ idAgent: 1 }, { idAgent: 2 }], retiredAgents: [{ idAgent: 3 }], companies: COMPANIES });
  m.current.mockResolvedValue(true);
  m.create.mockResolvedValue({ id: 7, status: 'pending', result: null, answer: null });
  m.user.mockResolvedValue({ id: 'admin1', email: 'admin@example.com' });
  m.admin.mockResolvedValue({ canManage: true });
  m.finish.mockResolvedValue(true);
});

describe('ask', () => {
  it('takes the person from the message and not from the request', async () => {
    const r = await postAsk(request({ ...question, person: 'boss@example.com' }));
    expect(r.status).toBe(200);
    expect(m.person).toHaveBeenCalledWith(expect.objectContaining({ idAgent: 1 }), 3, 4);
    expect(m.create.mock.calls[0][0]).toMatchObject({ from: 1, to: 2, person: PERSON, refusal: null });
  });
  it('does not exist while the feature is off', async () => {
    vi.stubEnv('AGENT_TALKS', '');
    expect((await postAsk(request(question))).status).toBe(404);
    expect(m.agent).not.toHaveBeenCalled();
  });
  it('refuses the key of the projects bridge and an unknown key', async () => {
    m.agent.mockResolvedValue({ idAgent: 1, code: 'asker', scope: 'projects' });
    expect((await postAsk(request(question))).status).toBe(401);
    m.agent.mockResolvedValue(null);
    expect((await postAsk(request(question))).status).toBe(401);
  });
  it.each([
    ['a message of another conversation', () => m.person.mockResolvedValue(null)],
    ['a project', () => m.person.mockResolvedValue({ ...PERSON, idProject: 5 })],
    ['an old message', () => m.current.mockResolvedValue(false)],
    ['a person outside the pilot', () => m.person.mockResolvedValue({ ...PERSON, id: 'u2' })],
  ])('refuses %s and records nothing', async (_name, arrange) => {
    arrange();
    expect((await postAsk(request(question))).status).toBe(403);
    expect(m.create).not.toHaveBeenCalled();
  });
  it('refuses a question to itself and to an unknown agent', async () => {
    for (const to of ['asker', 'nobody']) expect((await postAsk(request({ ...question, to }))).status).toBe(403);
  });
  it.each([
    ['a protected agent', { to: 'boss' }, 'blocked'],
    ['personal data, before any permission', { question: '¿Cuál es el salario del gerente?', topic: 'any' }, 'personal-data'],
    ['personal data for a protected agent', { to: 'boss', question: '¿Cuál es el salario del gerente?' }, 'personal-data'],
    ['a company of other people', { company: 'FARMA' }, 'person'],
  ])('records the refusal of %s', async (_name, change, refusal) => {
    await postAsk(request({ ...question, ...change }));
    expect(m.create.mock.calls[0][0].refusal).toBe(refusal);
  });
  it('needs the access of the person to both agents, and a retired agent does not count', async () => {
    m.access.mockResolvedValue({ canUseChat: true, agents: [{ idAgent: 1 }], retiredAgents: [{ idAgent: 2 }], companies: COMPANIES });
    await postAsk(request(question));
    expect(m.create.mock.calls[0][0].refusal).toBe('person');
  });
  it('hides secrets before it stores the question', async () => {
    await postAsk(request({ ...question, question: 'password: hunter2345' }));
    expect(m.create.mock.calls[0][0].ask.question).not.toContain('hunter2345');
  });
  it('reads a result only through the agent that asked', async () => {
    m.result.mockResolvedValue(null);
    expect((await readAsk(request(undefined, '?id=7'))).status).toBe(404);
    expect(m.result).toHaveBeenCalledWith(1, 7);
  });
});

describe('claim, ack and answer', () => {
  const found = { id: 7, token: 't', from: 'asker', fromName: 'Asker', idFrom: 1, to: 'other', person: { id: 'u1', name: 'P', email: PERSON.email }, topic: 'sales', company: 'RYAN', question: 'q', route: 'direct', at: 'a', expiresAt: 'b' };
  beforeEach(() => m.agent.mockResolvedValue({ idAgent: 2, code: 'other', scope: 'channel' }));
  it('signs the question with the key of the agent that answers', async () => {
    m.claim.mockResolvedValue(found);
    const { question: q } = await (await claim(request({}))).json();
    expect(q.signature).toBe(createHmac('sha256', KEY).update(q.payload, 'utf8').digest('hex'));
    expect(JSON.parse(q.payload)).toMatchObject({ id: 7, person: { email: PERSON.email }, topic: 'sales' });
    expect(q.payload).not.toContain('idFrom');
  });
  it('checks the person again: a lost access or a closed pilot refuses the question', async () => {
    m.claim.mockResolvedValue(found);
    m.access.mockResolvedValue({ canUseChat: true, agents: [{ idAgent: 2 }], retiredAgents: [], companies: COMPANIES });
    expect((await (await claim(request({}))).json()).question).toBeNull();
    expect(m.finish).toHaveBeenCalledWith(2, 7, 't', { refused: 'person' });
  });
  it('never gives a question to a protected agent', async () => {
    m.agent.mockResolvedValue({ idAgent: 3, code: 'Boss', scope: 'channel' });
    expect((await (await claim(request({}))).json()).question).toBeNull();
    expect(m.claim).not.toHaveBeenCalled();
  });
  it('gives 409 for a late confirmation', async () => {
    m.ack.mockResolvedValue(false);
    expect((await ack(request({ id: 7, token: 't' }))).status).toBe(409);
  });
  it.each([
    ['an answer with personal data', { answer: 'El salario es 3.000.000' }, { refused: 'personal-data' }],
    ['personal data after the size limit', { answer: `${'x '.repeat(7000)} salario` }, { refused: 'personal-data' }],
    ['an unknown code', { refused: 'made-up' }, { failed: true }],
    ['a refusal', { refused: 'person' }, { refused: 'person' }],
    ['an answer', { answer: 'Three orders.' }, { answer: 'Three orders.' }],
  ])('records %s', async (_name, body, outcome) => {
    await answer(request({ id: 7, token: 't', ...body }));
    expect(m.finish).toHaveBeenCalledWith(2, 7, 't', outcome);
  });
});

describe('late results', () => {
  const item = { id: 7, status: 'answered', result: null, answer: 'Three.', to: 'Other', topic: 'sales', idConversation: 3, idMessage: 4, person: { id: 'u1', email: PERSON.email, active: true }, idTo: 2, company: 'RYAN' };
  const get = async () => (await (await updates(request())).json()).results[0];
  it('gives the answer to a person that still has the access, without the data of that person', async () => {
    m.late.mockResolvedValue([item]);
    const r = await get();
    expect(r).toMatchObject({ answer: 'Three.' });
    expect(JSON.stringify(r)).not.toContain(PERSON.email);
  });
  it.each([
    ['is not active', { person: { ...item.person, active: false } }],
    ['left the pilot', { person: { ...item.person, id: 'u2' } }],
    ['lost the agent', { idTo: 9 }],
    ['lost the company', { company: 'FARMA' }],
  ])('keeps the answer when the person %s', async (_name, change) => {
    m.late.mockResolvedValue([{ ...item, ...change }]);
    expect(await get()).toMatchObject({ status: 'refused', result: 'person', answer: null });
  });
});

describe('cards', () => {
  it('decides with the session and not with a name in the request', async () => {
    const r = await decide(request({ card: 4, hash: 'h', choice: 'once', email: 'other@example.com' }));
    expect(r.status).toBe(200);
    expect(m.decide.mock.calls[0].slice(0, 4)).toEqual(['admin@example.com', 4, 'h', 'once']);
  });
  it('needs a session and a known choice', async () => {
    expect((await decide(request({ card: 4, hash: 'h', choice: 'yes' }))).status).toBe(400);
    m.user.mockResolvedValue(null);
    expect((await decide(request({ card: 4, hash: 'h', choice: 'once' }))).status).toBe(401);
    expect((await cards()).status).toBe(401);
    expect(m.decide).not.toHaveBeenCalled();
  });
});

describe('administration', () => {
  it('is only for administrators', async () => {
    m.admin.mockResolvedValue({ canManage: false });
    expect((await audit(request())).status).toBe(403);
    expect((await manage(request({ action: 'texts', id: 1 }))).status).toBe(403);
  });
  it('gives no text to an administrator outside the list, and nobody is in the list by default', async () => {
    const list = await (await audit(request())).json();
    expect(list.canReadTexts).toBe(false);
    expect(list.agents.find((a: { code: string }) => a.code === 'boss').canReceive).toBe(false);
    expect((await manage(request({ action: 'texts', id: 1 }))).status).toBe(403);
    expect(m.texts).not.toHaveBeenCalled();
  });
  it('gives the text to a reader and says who read it', async () => {
    vi.stubEnv('AGENT_TALKS_TEXT_READERS', 'admin1');
    m.texts.mockResolvedValue({ question: 'q', answer: 'a', textUntil: 'z' });
    expect((await manage(request({ action: 'texts', id: 1 }))).status).toBe(200);
    expect(m.texts).toHaveBeenCalledWith(1, 'admin@example.com');
  });
  it('asks for a confirmation before it changes a permission', async () => {
    const body = { action: 'permission', from: 'asker', to: 'other', topics: [], maxPerDay: 5, blocked: true };
    expect((await manage(request(body))).status).toBe(409);
    expect(m.save).not.toHaveBeenCalled();
    expect((await manage(request({ ...body, confirmed: true }))).status).toBe(200);
    expect(m.save).toHaveBeenCalledWith(expect.objectContaining({ blocked: true }), 'admin@example.com');
  });
});
