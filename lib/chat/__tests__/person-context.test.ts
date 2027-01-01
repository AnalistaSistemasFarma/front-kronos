import { beforeEach, describe, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({ gate: vi.fn(), message: vi.fn(), messages: vi.fn(), projects: vi.fn(), project: vi.fn(), file: vi.fn(), members: vi.fn(), event: vi.fn(), events: vi.fn(), owner: vi.fn(), module: vi.fn(), agent: vi.fn(), conversations: vi.fn(), raw: vi.fn() }));
vi.mock('server-only', () => ({}));
vi.mock('../../prisma', () => ({ prisma: {
  chatMessage: { findFirst: m.message, findMany: m.messages }, chatProject: { findMany: m.projects, findFirst: m.project }, chatProjectFile: { findFirst: m.file },
  chatProjectMember: { count: m.members }, chatProjectEvent: { create: m.event, findMany: m.events }, chatConversation: { findMany: m.conversations }, $queryRaw: m.raw,
} }));
vi.mock('../agent-auth', () => ({ authenticateAgent: m.agent, resolveAgentConversation: m.gate }));
vi.mock('../../avatar/responsables', () => ({ readAgentOwnerIds: m.owner }));
vi.mock('../projects', () => ({ projectModuleCompanies: m.module }));
vi.mock('../../proyectos/matrices', () => ({ archivosParaAgente: async () => [] })); // english-check-ignore: existing name
vi.mock('../../proyectos/cronograma', () => ({ cronogramaParaAgente: async () => null })); // english-check-ignore: existing name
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
  for (const f of [m.event, m.file]) f.mockReset(); // A test changes what they do.
  m.agent.mockResolvedValue(AGENT);
  m.gate.mockResolvedValue({ id: 70, kind: 'project', idProject: 5 });
  m.message.mockResolvedValue(author());
  m.owner.mockResolvedValue(new Set());
  m.module.mockResolvedValue([{ idCompany: 1 }]);
  for (const list of [m.messages, m.projects]) list.mockResolvedValue([]);
  m.project.mockResolvedValue(null);
  m.members.mockResolvedValue(2);
  m.conversations.mockResolvedValue([{ id: 44, title: 'T', project: { id_project: 5, name: 'P' } }]);
  m.raw.mockResolvedValue([]);
  m.events.mockResolvedValue([]);
});

describe('who is asking', () => {
  it('is the author of the message, checked in that conversation of the agent of the key', async () => {
    await ask('view=chat');
    expect(m.gate).toHaveBeenCalledWith(9, 70, 'projects');
    expect(m.message.mock.calls[0][0].where).toMatchObject({ id: 500, id_conversation: 70, role: 'user', created_at: { gt: expect.any(Date) } });
    expect(m.conversations.mock.calls[0][0].where).toEqual({ kind: 'direct', id_agent: 9, id_user: 'ana', archived: false });
    expect(m.messages.mock.calls[0][0].where).toMatchObject({ id_conversation: { in: [44] } });
  });

  it('cannot be chosen by the caller', async () => {
    await ask('view=chat&idUser=luis&person=luis&email=luis@x.co');
    expect(JSON.stringify([m.messages.mock.calls, m.conversations.mock.calls])).not.toContain('luis');
  });

  it.each([
    ['a conversation of another agent', () => m.gate.mockResolvedValue(null)],
    ['a group', () => m.gate.mockResolvedValue({ id: 70, kind: 'group' })],
    ['an old message, or one of another conversation', () => m.message.mockResolvedValue(null)],
    ['a message without a person', () => m.message.mockResolvedValue({ userAuthor: null })],
    ['a person who left', () => m.message.mockResolvedValue(author({ isActive: false }))],
    ['a person who is not a member', () => m.members.mockResolvedValue(0)],
    ['a supplier', () => m.message.mockResolvedValue(author({ role: 'supplier' }))],
    ['a direct chat of somebody else', () => m.gate.mockResolvedValue({ id: 70, kind: 'direct', idUser: 'luis' })],
  ])('%s gets the same 404', async (_name, change) => {
    change();
    for (const view of ['digest', 'chat', 'projects', 'project&idProject=5', 'messages', 'file&idFile=1']) expect((await ask(`view=${view}`)).status).toBe(404);
    expect(m.messages).not.toHaveBeenCalled();
    expect(m.projects).not.toHaveBeenCalled();
  });

  it('with open=1 only while the message waits, and never behind another author', async () => {
    m.messages.mockResolvedValueOnce([{ id: 500, id_user_author: 'ana' }]);
    expect((await ask('view=chat&open=1')).status).toBe(200);
    for (const waiting of [[], [{ id: 499, id_user_author: 'ana' }], [{ id: 500, id_user_author: 'ana' }, { id: 498, id_user_author: 'luis' }]]) {
      m.messages.mockResolvedValueOnce(waiting);
      expect((await ask('view=chat&open=1')).status).toBe(404);
    }
  });

  it('a pasted key does not travel, and a search has a limit', async () => {
    const row = { id: 7, role: 'user', body: 'la clave es Azul-2026-x y el pedido 45', created_at: new Date(), id_conversation: 44, userAuthor: { name: 'Ana', email: 'a' }, agentAuthor: null, attachments: [] };
    m.messages.mockResolvedValue([row]);
    const text = JSON.stringify(await (await ask('view=chat')).json());
    expect(text).not.toContain('Azul-2026-x');
    expect(text).toContain('pedido 45');
    m.raw.mockResolvedValue([{ id: 7, oldest: 3, looked: 4000 }]);
    expect(await (await ask('view=chat&q=pedido%20100%25')).json()).toMatchObject({ next: 3 });
    expect(JSON.stringify(m.raw.mock.calls[0][0].values)).toContain('100\\\\%');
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

  describe('somebody who is not a member leaves one line for each kind of data in a read session', () => {
    const lines: Array<{ id_event: number; detail: string; changes: string; id_project: number }> = [];
    const message = { id: 7, role: 'user', body: 'hola', created_at: new Date(), id_conversation: 44, userAuthor: { name: 'Eva', email: 'e' }, agentAuthor: null, attachments: [] };
    const thread = (members: object[]) => m.conversations.mockResolvedValue([{ id: 44, title: 'T', project: { id_project: 8, name: 'P', members } }]);

    beforeEach(() => {
      lines.length = 0;
      m.message.mockResolvedValue(author({ role: 'admin' }));
      m.project.mockResolvedValue({ id_project: 8, name: 'P', members: [], files: [] });
      m.file.mockResolvedValue({ file_name: 'a.txt', content_type: 'text/plain', onedrive_item_id: null, id_project: 8, project: { members: [] } });
      m.messages.mockResolvedValue([message]);
      thread([]);
      m.event.mockImplementation(async ({ data }) => void lines.push({ id_event: lines.length + 1, ...data }));
      m.events.mockImplementation(async ({ where }) => lines.filter((l) => l.id_project === where.id_project).reverse());
    });

    it.each([['messages&idThread=44', 'mensajes'], ['messages&q=hola', 'mensajes'], ['file&idFile=4', 'archivos'], ['project&idProject=8', 'estado']])('%s is written down with who, agent and kind', async (view, kind) => {
      m.raw.mockResolvedValue([{ id: 7, oldest: 7, looked: 1 }]);
      await ask(`view=${view}`);
      expect(lines).toHaveLength(1);
      expect(lines[0]).toMatchObject({ id_project: 8, id_user: 'ana', id_agent: 9, action: 'leer' });
      expect(lines[0].detail).toMatch(new RegExp(`demo.*${kind}.*Ana.*administrador`));
    });

    it('the same kind again leaves nothing more, also at the same time, and no line is ever changed', async () => {
      await Promise.all([ask('view=project&idProject=8'), ask('view=messages&idThread=44'), ask('view=file&idFile=4'), ask('view=messages&idThread=44'), ask('view=file&idFile=4')]);
      expect(lines.map((l) => JSON.parse(l.changes).kind).sort()).toEqual(['files', 'messages', 'state']);
      expect(m.events.mock.calls[0][0].where.created_at.gt.getTime()).toBeGreaterThan(Date.now() - 61 * 60_000);
    });

    it('another conversation is another session', async () => {
      lines.push({ id_event: 1, id_project: 8, detail: 'x', changes: JSON.stringify({ conversation: 71, kind: 'messages' }) });
      await ask('view=messages&idThread=44');
      expect(lines).toHaveLength(2);
    });

    it('a member, a search without results and a list leave nothing', async () => {
      thread([{ role: 'editor' }]);
      await ask('view=messages&idThread=44');
      thread([]);
      m.messages.mockResolvedValue([]);
      await ask('view=messages&idThread=44');
      await ask('view=projects');
      expect(lines).toHaveLength(0);
    });

    it('without the line there is no data', async () => {
      m.event.mockRejectedValue(new Error('down'));
      await expect(ask('view=messages&idThread=44')).rejects.toThrow('down');
    });
  });

  it('messages and files keep the same limit', async () => {
    await ask('view=messages&idThread=33');
    expect(m.conversations.mock.calls[0][0].where).toMatchObject({ kind: 'project', id: 33, project: { members: { some: { id_user: 'ana' } } } });
    await ask('view=file&idFile=4');
    expect(m.file.mock.calls[0][0].where.project).toMatchObject({ members: { some: { id_user: 'ana' } } });
  });

  it('a direct chat has no other readers', async () => {
    m.gate.mockResolvedValue({ id: 70, kind: 'direct', idUser: 'ana' });
    expect(await (await ask('view=digest')).json()).toMatchObject({ otherReaders: 0 });
    expect(m.members).not.toHaveBeenCalled();
  });

  it('the digest of a project leaves that project out and says how many others read', async () => {
    const digest = await (await ask('view=digest')).json();
    expect(m.projects.mock.calls[0][0].where.id_project).toEqual({ not: 5 });
    expect(digest).toMatchObject({ otherReaders: 2, everyProject: false, person: { name: 'Ana' } });
    // A deactivated member does not read, and the person is not another reader.
    expect(m.members.mock.calls.at(-1)![0].where).toEqual({ id_project: 5, id_user: { not: 'ana' }, user: { isActive: true } });
  });
});
