import { beforeEach, describe, expect, it, vi } from 'vitest';
import { personHasLastWord, sameMemory, validateMemory, validateOperations } from '../project-memory-rules';

const m = vi.hoisted(() => ({ guard: vi.fn(), list: vi.fn(), add: vi.fn(), correct: vi.fn(), agent: vi.fn(), gate: vi.fn(), apply: vi.fn() }));
vi.mock('server-only', () => ({}));
vi.mock('../../chat/projects-guard', () => ({ guardProject: m.guard, archivedProject: () => new Response(null, { status: 403 }) }));
vi.mock('../../chat/http', () => {
  const answer = (body: unknown, init?: ResponseInit) => new Response(JSON.stringify(body), init);
  return {
    jsonNoStore: answer, badRequest: (error: string) => answer({ error }, { status: 400 }), forbidden: (error: string) => answer({ error }, { status: 403 }),
    unauthorized: () => answer({}, { status: 401 }), serverError: (_w: string, e: unknown) => { throw e; }, readJsonBody: async (r: Request) => r.json().catch(() => null),
  };
});
vi.mock('../../chat/agent-auth', () => ({ authenticateAgent: m.agent }));
vi.mock('../../chat/projects', () => ({ assertAgentProjectConversation: m.gate }));
vi.mock('../project-memory', () => ({ listProjectMemory: m.list, memoryHistory: async () => [], addMemory: m.add, correctMemory: m.correct, applyAgentMemory: m.apply, MemoryError: class extends Error {} }));

import { GET, PATCH, POST } from '../../../app/api/proyectos/[id]/memoria/route';
import { POST as AGENT } from '../../../app/api/chat/agent/projects/memory/route';

const today = '2026-12-25';
const params = { params: Promise.resolve({ id: '7' }) };
const req = (body?: object) => new Request('http://x', body ? { method: 'POST', body: JSON.stringify(body) } : undefined) as never;
const as = (role: string, archived = false) => m.guard.mockResolvedValue({ user: { email: 'a@b.co' }, project: { idProject: 7, role, archived } });
const good = { kind: 'decision', body: 'Se usa el envase de vidrio.' };

beforeEach(() => {
  vi.clearAllMocks();
  m.list.mockResolvedValue([{ id: 3, status: 'active' }]);
  m.apply.mockResolvedValue({ added: 1 });
});

describe('rules', () => {
  it('accepts an item and uses today without a date', () => {
    expect(validateMemory({ ...good, responsible: ' Ana  Ruiz ' }, today)).toEqual({ value: { kind: 'decision', body: good.body, responsible: 'Ana Ruiz', date: today } });
  });
  it.each([[{ kind: 'x' }], [{ kind: 'toString' }], [{ body: 'no' }], [{ body: 'x'.repeat(601) }], [{ date: '2026-13-01' }], [{ date: '2027-01-01' }], [{ date: 'ayer' }]])('rejects %o', (change) => {
    expect(validateMemory({ ...good, ...change }, today)).toHaveProperty('error');
  });
  it('asks for the source message of every operation', () => {
    expect(validateOperations([{ op: 'add', messageId: 5, replaces: 3, ...good }, { op: 'resolve', messageId: 5, id: 3 }], today)).toHaveProperty('value');
    for (const bad of [[], 'x', [null], [{ op: 'add', ...good }], [{ op: 'resolve', messageId: 5 }], [{ op: 'delete', messageId: 5, id: 3 }], Array(13).fill({ op: 'resolve', messageId: 5, id: 3 })]) {
      expect(validateOperations(bad, today)).toHaveProperty('error');
    }
  });
  it('an old message does not undo the correction of a person', () => {
    const item = { byAgent: true, updatedBy: 'Ana', updatedAt: '2026-12-26T05:22:39.044Z', date: '2026-12-26' };
    expect(personHasLastWord(item, '2026-12-26T05:21:40.000Z')).toBe(true);
    expect(personHasLastWord(item, '2026-12-26T05:30:00.000Z')).toBe(false);
    expect(personHasLastWord({ ...item, updatedBy: null, updatedAt: null }, '2026-12-20T05:00:00.000Z')).toBe(false);
    expect(personHasLastWord({ byAgent: false, updatedBy: null, updatedAt: null, date: '2026-12-26' }, '2026-12-25T05:00:00.000Z')).toBe(true);
  });

  it('knows the same fact with other accents and order', () => {
    expect(sameMemory('Se usará el envase de vidrio ámbar', 'el envase de vidrio ambar se usara')).toBe(true);
    expect(sameMemory('Se usa el envase de vidrio', 'Se usa el envase de plástico reciclado')).toBe(false);
  });
});

describe('members', () => {
  it('a reader sees it and does not change it', async () => {
    as('reader');
    expect(await (await GET(req(), params)).json()).toMatchObject({ canEdit: false });
    expect((await POST(req(good), params)).status).toBe(403);
    expect((await PATCH(req({ id: 3, action: 'removed' }), params)).status).toBe(403);
    expect(m.add).not.toHaveBeenCalled();
  });
  it('an editor adds, corrects and removes', async () => {
    as('editor');
    expect((await POST(req(good), params)).status).toBe(200);
    expect((await PATCH(req({ id: 3, action: 'removed' }), params)).status).toBe(200);
    expect((await PATCH(req({ id: 3, action: 'edit', ...good }), params)).status).toBe(200);
    expect((await PATCH(req({ id: 99, action: 'removed' }), params)).status).toBe(404);
    expect((await PATCH(req({ id: 3, action: 'other' }), params)).status).toBe(400);
  });
  it('nobody writes in an archived project, and a stranger gets the answer of the gate', async () => {
    as('owner', true);
    expect((await POST(req(good), params)).status).toBe(403);
    m.guard.mockResolvedValue({ response: new Response(null, { status: 404 }) });
    expect((await GET(req(), params)).status).toBe(404);
  });
});

describe('agents', () => {
  const body = { idConversation: 9, operations: [{ op: 'add', messageId: 5, ...good }] };
  it('only with the key of projects and in its own conversation', async () => {
    m.agent.mockResolvedValue(null);
    expect((await AGENT(req(body))).status).toBe(401);
    m.agent.mockResolvedValue({ idAgent: 1, displayName: 'Demo', scope: 'channel' });
    expect((await AGENT(req(body))).status).toBe(404);
    m.agent.mockResolvedValue({ idAgent: 1, displayName: 'Demo', scope: 'projects' });
    m.gate.mockResolvedValue(null);
    expect((await AGENT(req(body))).status).toBe(404);
    m.gate.mockResolvedValue({ idProject: 7 });
    expect((await AGENT(req(body))).status).toBe(200);
    expect(m.apply).toHaveBeenCalledWith(7, 9, { id: 1, name: 'Demo' }, [expect.objectContaining({ op: 'add', messageId: 5 })]);
    expect((await AGENT(req({ ...body, operations: [] }))).status).toBe(400);
  });
});
