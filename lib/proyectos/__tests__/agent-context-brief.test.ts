import { beforeEach, describe, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({ agent: vi.fn(), gate: vi.fn(), project: vi.fn(), brief: vi.fn() }));
vi.mock('server-only', () => ({}));
vi.mock('../../prisma', () => ({ prisma: { chatProject: { findUnique: m.project }, chatMessage: { findMany: async () => [] } } }));
vi.mock('../../chat/http', () => {
  const answer = (body: unknown, init?: ResponseInit) => new Response(JSON.stringify(body), init);
  return { jsonNoStore: answer, badRequest: (error: string) => answer({ error }, { status: 400 }), unauthorized: () => answer({}, { status: 401 }), serverError: (_w: string, e: unknown) => { throw e; } };
});
vi.mock('../../chat/agent-auth', () => ({ authenticateAgent: m.agent }));
vi.mock('../../chat/projects', () => ({ assertAgentProjectConversation: m.gate }));
vi.mock('../../chat/projects-links', () => ({ vinculosDelProyecto: async () => ({ emails: [], requests: [] }) })); // english-check-ignore: existing name
vi.mock('../../chat/notifyProjectMention', () => ({ personasDelProyecto: async () => [] })); // english-check-ignore: existing name
vi.mock('../matrices', () => ({ archivosParaAgente: async () => [] })); // english-check-ignore: existing name
vi.mock('../cronograma', () => ({ cronogramaParaAgente: async () => null })); // english-check-ignore: existing name
vi.mock('../equipo', () => ({ equipoParaAgente: async () => ({ enabled: false, maxParallel: 1, members: [] }) })); // english-check-ignore: existing name
vi.mock('../project-brief', () => ({ projectBrief: m.brief }));

import { NextRequest } from 'next/server';
import { GET } from '../../../app/api/chat/agent/projects/context/route';

const ask = () => GET(new NextRequest('http://x/api/chat/agent/projects/context?idConversation=70'));

beforeEach(() => {
  vi.clearAllMocks();
  m.agent.mockResolvedValue({ idAgent: 9, code: 'demo', scope: 'projects' });
  m.gate.mockResolvedValue({ idProject: 5, perfil: 'none' }); // english-check-ignore: existing field
  m.project.mockResolvedValue({
    id_project: 5, name: 'P', description: null, profile: 'none', instructions: 'Rules', updated_at: new Date(0), company: { id_company: 1, company: 'C' }, files: [], conversations: [],
  });
});

describe('brief in the context of a project', () => {
  it('goes with the members and the memory of that project', async () => {
    m.brief.mockResolvedValue({ members: [{ name: 'Ana', role: 'editor' }], memory: [] });
    const body = await (await ask()).json();
    expect(m.brief).toHaveBeenCalledWith(5, 70);
    expect(body.project).toMatchObject({ idProject: 5, instructions: 'Rules', brief: { members: [{ name: 'Ana' }] } });
  });

  it('is null when it fails, and the turn goes on', async () => {
    m.brief.mockRejectedValue(new Error('down'));
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const response = await ask();
    expect(response.status).toBe(200);
    expect((await response.json()).project).toMatchObject({ idProject: 5, brief: null });
  });

  it('is not read for a conversation of another agent', async () => {
    m.gate.mockResolvedValue(null);
    expect((await ask()).status).toBe(404);
    expect(m.brief).not.toHaveBeenCalled();
  });
});
