import { beforeEach, describe, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({ project: vi.fn(), events: vi.fn(), memory: vi.fn() }));
vi.mock('server-only', () => ({}));
vi.mock('../../prisma', () => ({ prisma: { chatProject: { findUnique: m.project }, chatProjectEvent: { findMany: m.events }, user: { findMany: async () => [] } } }));
vi.mock('../project-memory', () => ({ listProjectMemory: m.memory }));

import { fitBrief, MAX_BRIEF_BYTES, projectBrief, type ProjectBrief } from '../project-brief';

const AT = new Date('2026-12-28T15:00:00Z');
const message = (id: number, body: string) => ({ id, body, created_at: AT, userAuthor: { name: 'Ana' }, agentAuthor: null });
const thread = (id: number, title: string, messages: object[]) => ({ id, title, last_message_at: AT, agent: { display_name: 'Demo' }, messages });
const project = (conversations: object[]) => ({
  start_date: null, planned_end_date: null, actual_end_date: null, status: 'active', progress_override: null, priority: null, tasks: [], agents: [], conversations,
  members: [{ role: 'owner', user: { name: 'Ana', email: 'a@b.co', isActive: true } }],
});
const size = (value: unknown) => Buffer.byteLength(JSON.stringify(value), 'utf8');

beforeEach(() => {
  vi.clearAllMocks();
  m.events.mockResolvedValue([]);
  m.memory.mockResolvedValue([]);
});

describe('brief of a project', () => {
  it('masks what somebody pasted in another conversation, also when the cut falls in the middle', async () => {
    const key = `ghp_${'a1'.repeat(15)}`;
    m.project.mockResolvedValue(project([thread(4, 'clave: Azul-2026', [message(1, 'La contraseña es Verano2026* y el pedido 45'), message(2, `${'x '.repeat(245)}${key}`)])]));
    m.events.mockResolvedValue([{ detail: 'Cambió la descripción: token=abcd1234efgh', created_at: AT, id_user: null }]);
    const brief = await projectBrief(5, 70);
    const text = JSON.stringify(brief);
    for (const secret of ['Verano2026', 'Azul-2026', 'ghp_', 'abcd1234']) expect(text).not.toContain(secret);
    expect(text).toContain('el pedido 45');
    expect(brief).toMatchObject({ truncated: false, omitted: { memory: 0, threads: 0, events: 0 } });
  });

  it('has a limit of size: the newest stay, the other conversations keep their room, and it says that it was cut', () => {
    const full = {
      members: [{ name: 'Ana', role: 'dueño' }],
      memory: Array.from({ length: 300 }, (_, i) => ({ id: 300 - i, body: 'ñ'.repeat(600) })),
      threads: Array.from({ length: 8 }, (_, i) => ({ id: i, messages: Array.from({ length: 4 }, () => ({ body: 'á'.repeat(500) })) })),
      events: Array.from({ length: 40 }, () => ({ detail: 'e'.repeat(300) })),
    } as unknown as ProjectBrief;
    const brief = fitBrief(full);
    expect(size(brief)).toBeLessThanOrEqual(MAX_BRIEF_BYTES);
    expect(brief.truncated).toBe(true);
    expect(brief.memory[0].id).toBe(300);
    expect(brief.memory.length).toBeGreaterThan(10);
    expect(brief.threads.length).toBeGreaterThan(1);
    expect(brief.members).toHaveLength(1);
    expect(brief.omitted).toEqual({ memory: 300 - brief.memory.length, threads: 8 - brief.threads.length, events: 40 - brief.events.length });
  });
});
