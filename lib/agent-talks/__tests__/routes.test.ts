import { createHmac } from 'node:crypto';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({
  agent: vi.fn(), person: vi.fn(), access: vi.fn(), user: vi.fn(), admin: vi.fn(), create: vi.fn(), claim: vi.fn(), presence: vi.fn(), finish: vi.fn(), ack: vi.fn(), result: vi.fn(), late: vi.fn(), current: vi.fn(), told: vi.fn(),
  cards: vi.fn(), decide: vi.fn(), save: vi.fn(), texts: vi.fn(), excerpts: vi.fn(), reportExcerpts: vi.fn(), agents: vi.fn(),
  written: vi.fn(), createReport: vi.fn(), readReports: vi.fn(), listeners: vi.fn(), untold: vi.fn(), reportsTold: vi.fn(), reportText: vi.fn(),
  org: vi.fn(), saveOrg: vi.fn(),
  installed: vi.fn(), tell: vi.fn(), notices: vi.fn(), known: vi.fn(), seen: vi.fn(), sent: vi.fn(),
}));
const SETTINGS = expect.objectContaining({ openByDefault: false });
const PERMISSIONS = [{ to: null, allTopics: true }];
vi.mock('../../chat/agent-auth', () => ({ authenticateAgent: m.agent }));
vi.mock('../../chat/person-context', () => ({ personOfTurn: m.person }));
vi.mock('../../chat/access', () => ({ getChatAccess: m.access }));
vi.mock('../turn', () => ({ isCurrentMessage: m.current, textOfPerson: m.written }));
vi.mock('../report-store', () => ({
  createReport: m.createReport, readReports: m.readReports, listenersOf: m.listeners, untold: m.untold, markReportsTold: m.reportsTold, readReportText: m.reportText, readReportExcerpts: m.reportExcerpts,
  listReports: async () => [{ id: 9, topic: 'other', status: 'received' }],
}));
vi.mock('../notices', () => ({ noticesInstalled: m.installed, tellReaders: m.tell, noticesOf: m.notices, noticeIds: m.known, markSeen: m.seen, sentReports: m.sent }));
vi.mock('../org-store', () => ({ readOrg: m.org, saveOrg: m.saveOrg }));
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
  findAgent: async (code: string) => ({ asker: { id: 1, code: 'asker', name: 'Asker' }, other: { id: 2, code: 'other', name: 'Other' }, boss: { id: 3, code: 'boss', name: 'Boss' } })[code] ?? null,
  activeAgents: async () => [{ id: 1, code: 'asker', name: 'Asker' }, { id: 2, code: 'other', name: 'Other' }, { id: 3, code: 'boss', name: 'Boss' }],
  createQuestion: m.create, claimQuestion: m.claim, finishQuestion: m.finish, recordPresence: m.presence, acknowledgeQuestion: m.ack, readResult: m.result, lateResults: m.late, markTold: m.told,
  cardsOf: m.cards, decideCard: m.decide, savePermission: m.save, readTexts: m.texts, readExcerpts: m.excerpts, listPermissions: async () => [], permissionsFrom: async () => PERMISSIONS, agentsFor: m.agents,
  withDefaults: (stored: unknown[], agents: unknown[]) => [...stored, ...agents.map(() => 'default')],
  listQuestions: async () => [{ id: 1, topic: 'sales', status: 'answered' }],
}));

import { GET as readAsk, POST as postAsk } from '../../../app/api/chat/agent/talks/route';
import { POST as claim } from '../../../app/api/chat/agent/talks/claim/route';
import { POST as ack } from '../../../app/api/chat/agent/talks/ack/route';
import { POST as answer } from '../../../app/api/chat/agent/talks/answer/route';
import { GET as readReport, POST as sendReport } from '../../../app/api/chat/agent/talks/reports/route';
import { GET as due, POST as told } from '../../../app/api/chat/agent/talks/reports/due/route';
import { GET as updates } from '../../../app/api/chat/agent/talks/updates/route';
import { GET as notices, POST as seen } from '../../../app/api/chat/report-notices/route';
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
  vi.stubEnv('AGENT_TALKS_EDITORS', 'admin1,admin2');
  vi.stubEnv('AGENT_TALKS_REPORTS', 'boss:u1');
  vi.stubEnv('AGENT_TALKS_REPORT_READERS', 'boss:u1');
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
  it('gives the topics with the codes of the other agents', async () => {
    m.agents.mockResolvedValue({ agents: [{ code: 'other', name: 'Other', connected: true }], reportTo: [] });
    expect(await (await readAsk(request(undefined))).json()).toMatchObject({ permissions: PERMISSIONS, agents: [{ code: 'other', connected: true }], reportTo: [] });
    expect(m.agents.mock.calls[0].slice(0, 2)).toEqual([1, PERMISSIONS]);
  });
  it('says whether the communication is open by default, and lists what the default opens', async () => {
    m.agents.mockResolvedValue({ agents: [{ id: 2, code: 'other', name: 'Other', connected: true }], reportTo: [] });
    const read = async () => (await readAsk(request(undefined))).json();
    expect(await read()).toMatchObject({ defaultAccess: 'closed', permissions: PERMISSIONS });
    vi.stubEnv('AGENT_TALKS_DEFAULT', 'open');
    expect(await read()).toMatchObject({ defaultAccess: 'open', permissions: [...PERMISSIONS, 'default'], agents: [{ code: 'other', name: 'Other', connected: true }] });
    expect((await read()).agents[0]).not.toHaveProperty('id');
    vi.stubEnv('AGENT_TALKS_DEFAULT', undefined);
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
    expect(m.finish).toHaveBeenCalledWith(2, 7, 't', { refused: 'person' }, SETTINGS);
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
    ['a missing connection', { refused: 'no-connection' }, { refused: 'no-connection' }],
    ['a missing company', { refused: 'no-company-connection' }, { refused: 'no-company-connection' }],
    ['a refusal', { refused: 'person' }, { refused: 'person' }],
    ['an answer', { answer: 'Three orders.' }, { answer: 'Three orders.' }],
  ])('records %s', async (_name, body, outcome) => {
    await answer(request({ id: 7, token: 't', ...body }));
    expect(m.finish).toHaveBeenCalledWith(2, 7, 't', outcome, SETTINGS);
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
  describe('the texts in the list', () => {
    const list = async (query: string) => (await audit(new Request(`http://x/api/chat/talks${query}`))).json();
    beforeEach(() => {
      m.excerpts.mockResolvedValue(new Map([[1, { text: 'the question', answer: 'the answer' }]]));
      m.reportExcerpts.mockResolvedValue(new Map([[9, { text: 'the report', answer: null }]]));
    });
    it('never reads or sends one for a person outside the list, also when the request asks for them', async () => {
      const body = await list('?texts=1');
      expect(m.excerpts).not.toHaveBeenCalled();
      expect(m.reportExcerpts).not.toHaveBeenCalled();
      expect(JSON.stringify(body)).not.toMatch(/excerpt|the question|the answer|the report/);
    });
    it('gives them to a reader who asks, and says who read them', async () => {
      vi.stubEnv('AGENT_TALKS_TEXT_READERS', 'admin1');
      const body = await list('?texts=1');
      expect(body.questions[0].excerpt).toEqual({ text: 'the question', answer: 'the answer' });
      expect(body.reports[0].excerpt).toEqual({ text: 'the report', answer: null });
      expect(m.excerpts).toHaveBeenCalledWith([1], 'admin@example.com');
      expect(m.reportExcerpts).toHaveBeenCalledWith([9], 'admin1');
    });
    it('reads none while the list is not open', async () => {
      vi.stubEnv('AGENT_TALKS_TEXT_READERS', 'admin1');
      expect((await list('')).questions[0]).not.toHaveProperty('excerpt');
      expect(m.excerpts).not.toHaveBeenCalled();
    });
    it('keeps the list, without the texts, when the reading was not recorded', async () => {
      vi.stubEnv('AGENT_TALKS_TEXT_READERS', 'admin1');
      const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
      m.excerpts.mockRejectedValue(new Error('no record'));
      const body = await list('?texts=1');
      expect(body.questions).toEqual([{ id: 1, topic: 'sales', topicLabel: expect.any(String), status: 'answered' }]);
      expect(body.reports[0].excerpt.text).toBe('the report');
      expect(logged).toHaveBeenCalledOnce();
      logged.mockRestore();
    });
  });
  it('asks for a confirmation before it changes a permission', async () => {
    const body = { action: 'permission', from: 'asker', to: 'other', topics: [], maxPerDay: 5, blocked: true, before: { blocked: false } };
    expect((await manage(request(body))).status).toBe(409);
    expect(m.save).not.toHaveBeenCalled();
    const done = await manage(request({ ...body, confirmed: true }));
    expect(done.status).toBe(200);
    expect(await done.json()).toMatchObject({ ok: true, saved: { from: 'asker', to: 'other', blocked: true } });
    expect(m.save).toHaveBeenCalledWith(expect.objectContaining({ blocked: true }), { blocked: false }, 'admin@example.com');
  });
  it.each(['permission', 'org-save'])('only the editors change something: %s', async (action) => {
    for (const editors of ['', 'admin2', 'admin1,admin2,admin3']) {
      vi.stubEnv('AGENT_TALKS_EDITORS', editors);
      expect((await manage(request({ action, from: 'asker', to: 'other', topics: [], maxPerDay: 5, blocked: true, confirmed: true }))).status).toBe(403);
      expect((await (await audit(request())).json()).canEdit).toBe(false);
    }
    expect(m.save).not.toHaveBeenCalled();
    expect(m.saveOrg).not.toHaveBeenCalled();
  });
  it('an editor that is no longer an administrator changes nothing', async () => {
    m.admin.mockResolvedValue({ canManage: false });
    expect((await manage(request({ action: 'org-save', confirmed: true }))).status).toBe(403);
    expect(m.saveOrg).not.toHaveBeenCalled();
  });
  it('reads the organization chart and says who can change it', async () => {
    m.org.mockResolvedValue({ agents: [], version: 'v' });
    expect(await (await audit(request(undefined, '?org=1'))).json()).toEqual({ agents: [], version: 'v', canEdit: true });
    vi.stubEnv('AGENT_TALKS_EDITORS', '');
    expect((await (await audit(request(undefined, '?org=1'))).json()).canEdit).toBe(false);
  });
  it('saves the chart only with a confirmation, and says when another person saved first', async () => {
    const { TalkError } = await import('../store');
    const body = { action: 'org-save', bosses: [], lines: [], version: 'v' };
    expect(await (await manage(request(body))).json()).toMatchObject({ needsConfirmation: true });
    expect(m.saveOrg).not.toHaveBeenCalled();
    expect((await manage(request({ ...body, confirmed: true }))).status).toBe(200);
    expect(m.saveOrg).toHaveBeenCalledWith(expect.objectContaining({ version: 'v' }), expect.anything(), expect.any(Array), 'admin@example.com');
    m.saveOrg.mockRejectedValueOnce(new TalkError('x', 409));
    expect((await manage(request({ ...body, confirmed: true }))).status).toBe(409);
  });
});

describe('reports', () => {
  const news = { to: 'boss', text: 'Three lots came. password=hunter2abc', company: 'RYAN', idConversation: 3, idMessage: 4, idempotencyKey: 'abcdefgh' };
  const asBoss = () => {
    m.agent.mockResolvedValue({ idAgent: 3, code: 'boss', scope: 'channel' });
    m.access.mockResolvedValue({ canUseChat: true, agents: [{ idAgent: 3 }], companies: COMPANIES });
  };
  beforeEach(() => {
    m.written.mockResolvedValue('Dígale a Boss que llegaron tres lotes');
    m.createReport.mockImplementation(async ({ report, refusal }) => ({ id: 9, status: refusal ? 'refused' : 'received', result: refusal, text: refusal ? null : report.text }));
  });
  it('returns a fixed receipt and the exact stored text, without access of the person to the target', async () => {
    const r = await sendReport(request({ ...news, person: 'boss@example.com' }));
    const body = await r.json();
    expect(r.status).toBe(200);
    expect(body).toMatchObject({ id: 9, status: 'received', receipt: 'recibido', to: 'Boss', topicLabel: 'Otro tema' });
    expect(body.text).toContain('Three lots came.');
    expect(body.text).not.toContain('hunter2abc');
    expect(m.createReport.mock.calls[0][0]).toMatchObject({ from: 1, to: 3, person: PERSON });
  });
  it.each<[string, () => void]>([
    ['the feature gives no one the right', () => vi.stubEnv('AGENT_TALKS_REPORTS', '')],
    ['the person is not in the list', () => vi.stubEnv('AGENT_TALKS_REPORTS', 'boss:u2')],
    ['the server cannot tell who writes', () => m.person.mockResolvedValue(null)],
    ['it comes from a project', () => m.person.mockResolvedValue({ ...PERSON, idProject: 5 })],
    ['it is a recording or an old message', () => m.written.mockResolvedValue(null)],
    ['the person did not ask for it', () => m.written.mockResolvedValue('¿Qué sabe Boss de los lotes?')],
    ['the agent reports to itself', () => m.agent.mockResolvedValue({ idAgent: 3, code: 'boss', scope: 'channel' })],
  ])('refuses when %s', async (_name, change) => {
    change();
    expect((await sendReport(request(news))).status).toBe(403);
    expect(m.createReport).not.toHaveBeenCalled();
  });
  it('refuses personal data and the company of others, with a record', async () => {
    const r = await (await sendReport(request({ ...news, text: 'El salario de Juan Pérez es 5.000.000' }))).json();
    expect(r).toMatchObject({ status: 'refused', result: 'personal-data', receipt: null, text: null });
    expect(await (await sendReport(request({ ...news, company: 'FARMA' }))).json()).toMatchObject({ status: 'refused', result: 'person' });
  });
  it('lets only the target read, for a person of the function', async () => {
    m.readReports.mockResolvedValue([{ id: 9, topic: 'sales', text: 't' }]);
    const read = () => readReport(request(undefined, '?idConversation=3&idMessage=4'));
    expect((await read()).status).toBe(403);
    asBoss();
    expect((await (await read()).json()).reports).toEqual([{ id: 9, topic: 'sales', topicLabel: 'Ventas', text: 't' }]);
    expect(m.readReports).toHaveBeenCalledWith(3, 'u1', ['RYAN'], null);
    vi.stubEnv('AGENT_TALKS_REPORT_READERS', 'boss:u2');
    expect((await read()).status).toBe(403);
  });
  it('tells by conversation, urgent apart, and never to a person who lost the access', async () => {
    asBoss();
    m.listeners.mockResolvedValue([{ id: 'u1', email: 'person@example.com', idConversation: 5 }]);
    m.untold.mockResolvedValue([{ id: 8, topic: 'other', urgent: false }, { id: 9, topic: 'other', urgent: true }]);
    const body = await (await due(request())).json();
    expect(body.due.map((d: { urgent: boolean; reports: { id: number }[] }) => [d.urgent, d.reports.map((r) => r.id)])).toEqual([[true, [9]], [false, [8]]]);
    m.access.mockResolvedValue({ canUseChat: true, agents: [], companies: COMPANIES });
    expect((await (await due(request())).json()).due).toEqual([]);
  });
  it('gives nothing to tell to an agent that receives no reports', async () => {
    expect((await (await due(request())).json()).due).toEqual([]);
    expect(m.listeners).not.toHaveBeenCalled();
  });
  it('marks what was told', async () => {
    asBoss();
    m.reportsTold.mockResolvedValue(true);
    expect((await told(request({ idConversation: 5, told: [9, 'x'] }))).status).toBe(200);
    expect(m.reportsTold).toHaveBeenCalledWith(3, 5, [9]);
    expect((await told(request({ idConversation: 5, told: [] }))).status).toBe(404);
    m.installed.mockResolvedValue(true);
    expect((await told(request({ idConversation: 5, told: [9] }))).status).toBe(200);
    expect(m.reportsTold).toHaveBeenCalledTimes(1);
  });
  it('shows them in the audit without text, and the text only to a reader', async () => {
    expect((await (await audit(request())).json()).reports).toEqual([{ id: 9, topic: 'other', topicLabel: 'Otro tema', status: 'received' }]);
    expect((await manage(request({ action: 'report-text', id: 9 }))).status).toBe(403);
    vi.stubEnv('AGENT_TALKS_TEXT_READERS', 'admin1');
    m.reportText.mockResolvedValue({ text: 't', textUntil: 'x' });
    expect((await manage(request({ action: 'report-text', id: 9 }))).status).toBe(200);
    expect(m.reportText).toHaveBeenCalledWith(9, 'admin1', undefined);
  });
  it('gives the sender the real state of the notice, and never fails after the report is stored', async () => {
    const send = () => sendReport(request(news));
    const receipt = async () => (await (await send()).json()).receipt;
    m.installed.mockResolvedValue(true);
    m.sent.mockResolvedValue([{ toName: 'Boss', state: 'told' }]);
    expect(await receipt()).toBe('Boss recibió su reporte y ya le avisó a su operador');
    expect(m.sent).toHaveBeenCalledWith({ person: 'u1', id: 9 }, expect.anything());
    m.sent.mockResolvedValue([{ toName: 'Boss', state: 'no-reader' }]);
    expect(await receipt()).toMatch(/^No se pudo entregar\. /);
    m.tell.mockRejectedValue(new Error('down'));
    const r = await send();
    expect(r.status).toBe(200);
    expect(await r.json()).toMatchObject({ status: 'received' });
  });
  it('leaves nothing for the agent to tell when the server tells it', async () => {
    m.agent.mockResolvedValue({ idAgent: 3, code: 'boss', displayName: 'Boss', scope: 'channel' });
    m.installed.mockResolvedValue(true);
    expect((await (await due(request())).json()).due).toEqual([]);
    expect(m.tell).toHaveBeenCalledWith({ id: 3, code: 'boss', name: 'Boss' }, expect.anything(), expect.anything());
    expect(m.untold).not.toHaveBeenCalled();
  });
});

describe('notices in the chat', () => {
  it('gives texts and states only to the person of the session', async () => {
    m.notices.mockResolvedValue([{ idMessage: 10 }]);
    m.known.mockResolvedValue([10]);
    expect(await (await notices(request(undefined, '?messages=10,x,-1,11&user=u2'))).json()).toEqual({ notices: [{ idMessage: 10 }], known: [10] });
    expect(m.notices).toHaveBeenCalledWith({ id: 'admin1', email: 'admin@example.com' }, [10, 11], expect.anything());
    m.sent.mockResolvedValue([{ id: 9 }]);
    expect(await (await notices(request(undefined, '?sent=5'))).json()).toEqual({ sent: [{ id: 9 }] });
    expect(m.sent).toHaveBeenCalledWith({ person: 'admin1', idConversation: 5 }, expect.anything());
    expect(await (await notices(request(undefined, '?sent=x'))).json()).toEqual({ sent: [] });
    expect(m.sent).toHaveBeenCalledTimes(1);
  });
  it('marks as seen for the person of the session, and nothing for an agent or with the feature off', async () => {
    expect((await seen(request({ seen: [{ message: 10, report: 9 }, 10, null, { message: 10, report: 'x' }] }))).status).toBe(200);
    expect(m.seen).toHaveBeenCalledWith({ id: 'admin1', email: 'admin@example.com' }, [{ message: 10, report: 9 }], expect.anything());
    expect((await seen(request({ seen: 10 }))).status).toBe(400);
    m.user.mockResolvedValue(null);
    expect((await seen(request({ seen: [10] }))).status).toBe(401);
    expect((await notices(request(undefined, '?messages=10'))).status).toBe(401);
    vi.stubEnv('AGENT_TALKS', '');
    expect((await seen(request({ seen: [10] }))).status).toBe(404);
    expect(m.seen).toHaveBeenCalledTimes(1);
  });
});
