import { beforeEach, describe, expect, it, vi } from 'vitest';

/*
 * Multi-company projects (2026-11-27, msg 41680); changed 2026-11-29 (Nicolás
 * Rivera): a member WITHOUT the conversation's agent assigned USES that agent,
 * but only in the project's conversations with it.
 */
const create = vi.hoisted(() => vi.fn());
const updateConv = vi.hoisted(() => vi.fn());
const mencionables = vi.hoisted(() => vi.fn());
const personas = vi.hoisted(() => vi.fn());
const notifyMention = vi.hoisted(() => vi.fn());

vi.mock('../../prisma', () => ({
  prisma: {
    $transaction: vi.fn(async (fn: (tx: unknown) => unknown) => fn({ chatMessage: { create }, chatConversation: { update: updateConv } })),
    chatProjectMesa: { findUnique: vi.fn(async () => null) },
    chatProject: { findUnique: vi.fn(async () => ({ name: 'P' })) },
    user: { findUnique: vi.fn(async () => ({ name: 'Sandy' })) },
  },
}));
vi.mock('../conversations', () => ({ messageInclude: {} }));
vi.mock('../projects', () => ({ mencionablesDelHilo: mencionables }));
vi.mock('../notifyProjectMention', () => ({ notifyProjectMention: notifyMention, personasDelProyecto: personas }));
vi.mock('../notifyPeople', () => ({ notifyPeopleMessage: vi.fn() }));

import { publicarMensajeDePersona, type ConversationGuardOk } from '../publicar-mensaje';
import type { WriteAccess } from '../projects';

const PRINCIPAL = { idAgent: 21, code: 'play', displayName: 'Play', handle: 'play' };
const OTRO = { idAgent: 22, code: 'doki', displayName: 'Doki', handle: 'doki' };

function guard(writable: WriteAccess): ConversationGuardOk {
  return {
    user: { id: 'u-sandy', email: 'sandy@gsslatam.com' },
    conversationId: 40,
    kind: 'project',
    idAgent: PRINCIPAL.idAgent,
    idProject: 43,
    projectRole: 'editor',
    projectWritable: writable,
  } as ConversationGuardOk;
}
const datos = (body: string) => ({ body, uploaded: [], clientIp: null, userAgent: null, now: new Date('2026-11-27T20:00:00Z') });

beforeEach(() => {
  vi.clearAllMocks();
  create.mockImplementation(async ({ data }: { data: Record<string, unknown> }) => ({ id: 1, created_at: new Date(), ...data }));
  mencionables.mockResolvedValue({ principal: PRINCIPAL, mencionables: [OTRO] });
  personas.mockResolvedValue([{ idUser: 'u-juan', email: 'juan.mora@gsslatam.com', handle: 'juan.mora' }]);
});

describe('publicarMensajeDePersona — member without the agent (onlyInThread, 2026-11-29)', () => {
  it('with the agent assigned: the principal is woken as always', async () => {
    const r = await publicarMensajeDePersona(guard({ ok: true }), datos('Hola'));
    expect(r.notifiedAgents).toEqual([PRINCIPAL.idAgent]);
    expect(create.mock.calls[0][0].data).not.toHaveProperty('delivered_at');
  });

  it('without the agent: uses the agent of THIS conversation (the principal is woken)', async () => {
    const r = await publicarMensajeDePersona(guard({ ok: true, onlyInThread: true, nota: 'x' }), datos('Hola'));
    expect(r.notifiedAgents).toEqual([PRINCIPAL.idAgent]);
    expect(create.mock.calls[0][0].data).not.toHaveProperty('delivered_at');
  });

  it('without the agent: other agents only if mencionablesDelHilo allows them', async () => {
    mencionables.mockResolvedValue({ principal: PRINCIPAL, mencionables: [] });
    const r = await publicarMensajeDePersona(guard({ ok: true, onlyInThread: true, nota: 'x' }), datos('@doki revise'));
    expect(r.notifiedAgents).toEqual([PRINCIPAL.idAgent]);
    expect(create.mock.calls[0][0].data).not.toHaveProperty('deliveries');
  });

  it('without the agent: a mention of only people goes to the people, not to the agent', async () => {
    const r = await publicarMensajeDePersona(guard({ ok: true, onlyInThread: true, nota: 'x' }), datos('@juan.mora revise'));
    expect(r.notifiedAgents).toEqual([]);
    expect(create.mock.calls[0][0].data.delivered_at).toBeInstanceOf(Date);
  });
});
