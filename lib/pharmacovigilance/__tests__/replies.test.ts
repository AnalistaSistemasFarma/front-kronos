import { describe, expect, it, vi } from 'vitest';
import type { AccesoCorreo } from '../../correo/db';
import { AUTO_CHECK_INTERVAL_MS, collectCaseReplies, replyEvent, shouldCheck, type CollectRepliesDeps } from '../replies';

const access = (idUser: string) => ({ idUser, nombre: idUser, email: `${idUser}@gsslatam.com`, empresas: [], empresasSolicitud: [] }) as AccesoCorreo; // english-check-ignore: legacy Correo module contract
const reply = { internetMessageId: '<r1@x>', from: { nombre: 'Juan', correo: 'juan@x.com' }, subject: 'RE: Reporte', receivedAt: '2026-12-18T10:00:00Z', text: '  Gracias  ' };

function deps(over: Partial<CollectRepliesDeps> = {}): CollectRepliesDeps {
  return {
    mode: 'mock',
    links: vi.fn(async () => [
      { idLink: 1, idUser: 'u1', mailbox: 'u1@gsslatam.com', conversationId: 'C1', idRequest: 9 },
      { idLink: 2, idUser: 'u1', mailbox: 'u1@gsslatam.com', conversationId: 'C2', idRequest: 9 },
      { idLink: 3, idUser: 'gone', mailbox: 'gone@gsslatam.com', conversationId: 'C3', idRequest: 9 },
    ]),
    accessOf: vi.fn(async (link) => (link.idUser === 'gone' ? null : access(link.idUser))),
    readThread: vi.fn(async (_a, link, onReply) => {
      if (link.idLink === 1) await onReply(reply);
      return { added: link.idLink === 1 ? 1 : 0 };
    }),
    record: vi.fn(async () => 1),
    ...over,
  };
}

describe('pharmacovigilance e-mail replies', () => {
  it('builds an email_in event visible for the reporter', () => {
    expect(replyEvent(9, reply)).toMatchObject({
      requestId: 9,
      type: 'email_in',
      visibility: 'reporter',
      channel: 'email',
      message: 'Gracias',
      emailTo: 'juan@x.com',
      emailSubject: 'RE: Reporte',
      userName: 'Juan',
      userId: null,
    });
    expect(replyEvent(9, { ...reply, text: ' ' }).message).toBe('(Correo sin texto)');
  });

  it('reads every linked thread with its owner access, once per owner, and records the replies', async () => {
    const d = deps();
    expect(await collectCaseReplies(9, d)).toEqual({ added: 1, errors: 0, unavailable: false });
    expect(d.accessOf).toHaveBeenCalledTimes(2);
    expect(d.readThread).toHaveBeenCalledTimes(2);
    expect(d.record).toHaveBeenCalledWith(expect.objectContaining({ type: 'email_in', requestId: 9 }));
  });

  it('reports Correo off as unavailable and counts thread errors without failing', async () => {
    expect(await collectCaseReplies(9, deps({ mode: 'off' }))).toEqual({ added: 0, errors: 0, unavailable: true });
    const failing = deps({
      readThread: vi.fn(async () => {
        throw new Error('graph down');
      }),
    });
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    expect(await collectCaseReplies(9, failing)).toEqual({ added: 0, errors: 2, unavailable: false });
  });

  it('throttles the automatic check per request; the button forces it', () => {
    const t = 1_000_000;
    expect(shouldCheck(501, false, t)).toBe(true);
    expect(shouldCheck(501, false, t + 1000)).toBe(false);
    expect(shouldCheck(501, true, t + 2000)).toBe(true);
    expect(shouldCheck(501, false, t + 2000 + AUTO_CHECK_INTERVAL_MS)).toBe(true);
  });
});
