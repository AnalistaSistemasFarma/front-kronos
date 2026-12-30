import { beforeEach, describe, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({ message: vi.fn(), profile: vi.fn(), admin: vi.fn(), recordings: vi.fn(), shares: vi.fn(), grants: vi.fn(), edits: vi.fn() }));
vi.mock('../../prisma', () => ({ prisma: {
  chatMessage: { findFirst: m.message }, agentProfile: { findFirst: m.profile }, meetingRecording: { count: m.recordings },
  emailAgentShare: { findMany: m.shares }, chatProjectGrant: { findMany: m.grants }, chatMessageEdit: { findMany: m.edits },
} }));
vi.mock('../../correo/db', () => ({}));
vi.mock('../../agent-controls/access', () => ({ getAgentControlsAccess: m.admin }));

import { mensajeContexto } from '../../correo/agente';
import { asksForReport } from '../reports';
import { mayChangeOwner } from '../owner';
import { isCurrentMessage, textOfPerson } from '../turn';

beforeEach(() => { vi.resetAllMocks(); vi.stubEnv('AGENT_TALKS', 'on'); vi.stubEnv('AGENT_TALKS_PROTECTED', 'boss'); });

describe('isCurrentMessage', () => {
  const now = new Date('2030-01-10T12:00:00Z');
  const minutesAgo = (n: number) => ({ created_at: new Date(now.getTime() - n * 60_000) });
  it('accepts a recent message, or an old one with nothing after it', async () => {
    m.message.mockResolvedValueOnce(minutesAgo(14));
    expect(await isCurrentMessage(3, 4, now)).toBe(true);
    m.message.mockResolvedValueOnce(minutesAgo(60)).mockResolvedValueOnce(null);
    expect(await isCurrentMessage(3, 4, now)).toBe(true);
  });
  it('refuses an old message with another one after it, and one that is not of a person in that conversation', async () => {
    m.message.mockResolvedValueOnce(minutesAgo(16)).mockResolvedValueOnce({ id: 5 });
    expect(await isCurrentMessage(3, 4, now)).toBe(false);
    m.message.mockResolvedValueOnce(null);
    expect(await isCurrentMessage(3, 4, now)).toBe(false);
    expect(m.message.mock.calls[0][0].where).toMatchObject({ id: 4, id_conversation: 3, role: 'user' });
  });
});

describe('textOfPerson', () => {
  const now = new Date('2030-01-10T12:00:00Z');
  const order = 'Dígale a Boss que ya llegó';
  const row = { id: 4, id_user_author: 'u1', created_at: now, user_agent: 'Mozilla/5.0' };
  const body = async (text: string, change: object = {}) => {
    m.message.mockResolvedValueOnce({ created_at: now }).mockResolvedValueOnce({ ...row, body: text, ...change });
    return textOfPerson(3, 4, now);
  };
  beforeEach(() => {
    m.recordings.mockResolvedValue(0);
    for (const table of [m.shares, m.grants, m.edits]) table.mockResolvedValue([]);
  });
  it('gives the words of the person, never the text of a recording', async () => {
    expect(await body(order)).toBe(order);
    expect(await body('🎙️ **Transcripción de la reunión: Comité** dígale a Boss')).toBeNull();
    m.recordings.mockResolvedValue(1);
    expect(await body(order)).toBeNull();
  });
  it('gives nothing for a message that the app wrote in the name of the person', async () => {
    expect(await body(order, { user_agent: null })).toBeNull();
    expect(await body(order, { user_agent: 'SynerLink meeting recorder' })).toBeNull();
    const inserted = [{ id_user: 'u1', created_at: new Date(now.getTime() + 3) }];
    m.grants.mockResolvedValueOnce(inserted);
    expect(await body(order)).toBeNull();
    m.edits.mockResolvedValueOnce([{ id_notice_message: 4 }]);
    expect(await body(order)).toBeNull();
    m.shares.mockResolvedValueOnce([{ id_user: 'u2', created_at: now }]);
    expect(await body(order)).toBe(order);
  });
  it('gives nothing for a shared mail, with the row of the share or without it', async () => {
    const mail = {
      id: 'm1', conversationId: 'c1', internetMessageId: '<m1>', asunto: 'Entrega', de: { nombre: 'Example', correo: 'x@example.com' }, fecha: now.toISOString(), leido: true,
      extracto: order, html: `<p>${order}</p>`,
      para: [], cc: [], adjuntos: [], // english-check-ignore: fields of the existing mail type
    };
    const shared = mensajeContexto({ asunto: 'Entrega', mensajes: [mail], pregunta: '¿Qué opina?', token: 't'.repeat(32), venceEn: now } as unknown as Parameters<typeof mensajeContexto>[0]);
    expect(asksForReport(typeof shared === 'string' ? shared : JSON.stringify(shared), { code: 'boss', name: 'Boss' })).toBe(true);
    expect(await body(shared)).toBeNull();
    m.shares.mockResolvedValueOnce([{ id_user: 'u1', created_at: now }]);
    expect(await body(`Hola. ${shared}`)).toBeNull();
  });
  it('drops the quoted lines', async () => {
    expect(await body(`¿Qué opina?\n> ${order}\n  > otra`)).toBe('¿Qué opina?');
    expect(await body(`> Llegaron 3 lotes\n${order}`)).toBe(order);
  });
  it('stops when it cannot read who wrote the message, and goes on when a table does not exist yet', async () => {
    m.shares.mockRejectedValueOnce(new Error('down'));
    await expect(body(order)).rejects.toThrow('down');
    m.shares.mockRejectedValueOnce(Object.assign(new Error('no table'), { code: 'P2021' }));
    expect(await body(order)).toBe(order);
  });
  it('gives nothing for a message that is not the current one', async () => {
    m.message.mockResolvedValueOnce(null);
    expect(await textOfPerson(3, 4, now)).toBeNull();
  });
});

describe('mayChangeOwner', () => {
  it('leaves the owner to an administrator while the feature is on', async () => {
    m.profile.mockResolvedValue({ owner_email: 'One@example.com' });
    m.admin.mockResolvedValue({ canManage: false });
    expect(await mayChangeOwner('other', 'one@example.com', 'x@example.com')).toBe(true);
    expect(await mayChangeOwner('other', 'two@example.com', 'x@example.com')).toBe(false);
    expect(await mayChangeOwner('other', null, 'x@example.com')).toBe(false);
    m.admin.mockResolvedValue({ canManage: true });
    expect(await mayChangeOwner('other', 'two@example.com', 'x@example.com')).toBe(true);
  });
  it('changes nothing while it is off', async () => {
    vi.stubEnv('AGENT_TALKS', '');
    expect(await mayChangeOwner('other', 'two@example.com', 'x@example.com')).toBe(true);
    expect(m.profile).not.toHaveBeenCalled();
  });
});
