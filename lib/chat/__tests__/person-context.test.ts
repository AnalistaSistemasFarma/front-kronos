import { beforeEach, describe, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({ gate: vi.fn(), message: vi.fn(), messages: vi.fn(), projects: vi.fn(), project: vi.fn(), file: vi.fn(), members: vi.fn(), event: vi.fn(), owner: vi.fn(), module: vi.fn(), agent: vi.fn() }));
vi.mock('server-only', () => ({}));
vi.mock('../../prisma', () => ({ prisma: {
  chatMessage: { findFirst: m.message, findMany: m.messages }, chatProject: { findMany: m.projects, findFirst: m.project }, chatProjectFile: { findFirst: m.file },
  chatProjectMember: { count: m.members }, chatProjectEvent: { create: m.event }, chatConversation: { findMany: async () => [] },
} }));
vi.mock('../agent-auth', () => ({ authenticateAgent: m.agent, resolveAgentConversation: m.gate }));
vi.mock('../../avatar/responsables', () => ({ readAgentOwnerIds: m.owner }));
vi.mock('../projects', () => ({ projectModuleCompanies: m.module }));
vi.mock('../../proyectos/matrices', () => ({ archivosParaAgente: async () => [] }));
vi.mock('../../proyectos/cronograma', () => ({ cronogramaParaAgente: async () => null }));
vi.mock('../../proyectos/project-brief', () => ({ projectBrief: async () => null }));
vi.mock('../http', () => {
  const answer = (body: unknown, init?: ResponseInit) => new Response(JSON.stringify(body), init);
  return { jsonNoStore: answer, NO_STORE: {}, badRequest: (error: string) => answer({ error }, { status: 400 }), unauthorized: () => answer({}, { status: 401 }), serverError: (_w: string, e: unknown) => { throw e; } };
});
vi.mock('../attachmentStorage', () => ({ downloadChatAttachment: vi.fn() }));

import { GET } from '../../../app/api/chat/agent/person/route';
import { NextRequest } from 'next/server';

const AGENT = { idAgent: 9, code: 'demo', scope: 'projects' };
const ask = async (query: string) => GET(new NextRequest(`http://x/api/chat/agent/person?idConversation=70&idMessage=500&${query}`));
const author = (o: object = {}) => ({ userAuthor: { id: 'ana', name: 'Ana', email: 'ana@x.co', role: 'user', isActive: true, ...o } });

beforeEach(() => {
  vi.clearAllMocks();
  m.agent.mockResolvedValue(AGENT);
  m.gate.mockResolvedValue({ id: 70, kind: 'project', idProject: 5 });
  m.message.mockResolvedValue(author());
  m.owner.mockResolvedValue(new Set());
  m.module.mockResolvedValue([{ idCompany: 1 }]);
  for (const list of [m.messages, m.projects]) list.mockResolvedValue([]);
  m.project.mockResolvedValue(null);
  m.members.mockResolvedValue(3);
});

describe('who is asking', () => {
  it('is the author of the message, checked in that conversation of the agent of the key', async () => {
    await ask('view=chat&q=caja');
    expect(m.gate).toHaveBeenCalledWith(9, 70, 'projects');
    expect(m.message.mock.calls[0][0].where).toMatchObject({ id: 500, id_conversation: 70, role: 'user', created_at: { gt: expect.any(Date) } });
    expect(m.messages.mock.calls[0][0].where).toMatchObject({ conversation: { kind: 'direct', id_agent: 9, id_user: 'ana' }, AND: [{ body: { contains: 'caja' } }] });
  });

  it('cannot be chosen by the caller', async () => {
    await ask('view=chat&idUser=luis&person=luis&email=luis@x.co');
    expect(JSON.stringify(m.messages.mock.calls)).not.toContain('luis');
  });

  it.each([
    ['a conversation of another agent', () => m.gate.mockResolvedValue(null)],
    ['a group', () => m.gate.mockResolvedValue({ id: 70, kind: 'group' })],
    ['an old message, or one of another conversation', () => m.message.mockResolvedValue(null)],
    ['a message without a person', () => m.message.mockResolvedValue({ userAuthor: null })],
    ['a person who left', () => m.message.mockResolvedValue(author({ isActive: false }))],
    ['a supplier', () => m.message.mockResolvedValue(author({ role: 'supplier' }))],
    ['a direct chat of somebody else', () => m.gate.mockResolvedValue({ id: 70, kind: 'direct', idUser: 'luis' })],
  ])('%s gets the same 404', async (_name, change) => {
    change();
    for (const view of ['digest', 'chat', 'projects', 'project&idProject=5', 'messages', 'file&idFile=1']) expect((await ask(`view=${view}`)).status).toBe(404);
    expect(m.messages).not.toHaveBeenCalled();
    expect(m.projects).not.toHaveBeenCalled();
  });

  it('needs a key', async () => {
    m.agent.mockResolvedValue(null);
    expect((await ask('view=digest')).status).toBe(401);
  });
});

describe('projects', () => {
  it('a person reads the ones where she is a member, and only with the module', async () => {
    await ask('view=projects');
    expect(m.projects.mock.calls[0][0].where).toEqual({ archived: false, agents: { some: { id_agent: 9 } }, members: { some: { id_user: 'ana' } } });
    m.module.mockResolvedValue([]);
    m.projects.mockClear();
    expect(await (await ask('view=projects')).json()).toEqual({ projects: [] });
    expect((await ask('view=project&idProject=5')).status).toBe(404);
    expect(m.projects).not.toHaveBeenCalled();
  });

  it.each([['admin', () => m.message.mockResolvedValue(author({ role: 'admin' }))], ['owner of the agent', () => m.owner.mockResolvedValue(new Set([9]))]])('the %s reads every project of the agent, and it is written down', async (_n, change) => {
    change();
    m.project.mockResolvedValue({ id_project: 8, name: 'P', members: [], files: [] });
    expect((await ask('view=project&idProject=8')).status).toBe(200);
    expect(m.project.mock.calls[0][0].where).toEqual({ archived: false, agents: { some: { id_agent: 9 } }, id_project: 8 });
    expect(m.event).toHaveBeenCalledTimes(1);
  });

  it('messages and files keep the same limit', async () => {
    await ask('view=messages&idThread=33');
    expect(m.messages.mock.calls[0][0].where.conversation).toMatchObject({ kind: 'project', id: 33, project: { members: { some: { id_user: 'ana' } } } });
    await ask('view=file&idFile=4');
    expect(m.file.mock.calls[0][0].where.project).toMatchObject({ members: { some: { id_user: 'ana' } } });
  });

  it('the digest of a project leaves that project out and says how many others read', async () => {
    const digest = await (await ask('view=digest')).json();
    expect(m.projects.mock.calls[0][0].where.id_project).toEqual({ not: 5 });
    expect(digest).toMatchObject({ otherReaders: 2, everyProject: false, person: { name: 'Ana' } });
  });
});
