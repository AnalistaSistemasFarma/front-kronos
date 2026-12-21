import { beforeEach, describe, expect, it, vi } from 'vitest';

// Replies to a mail sent from a request (pharmacovigilance cases): send through a draft to get the thread
// ids, link the thread, then read only the new messages from other people. Graph and the database are fakes.
const db = vi.hoisted(() => ({
  auditar: vi.fn(async () => undefined),
  vincularExistente: vi.fn(async () => ({ id: 77, conversationId: 'x', idRequest: 9, asunto: null, creadoEn: '', origen: 'VINCULADA' })), // english-check-ignore: legacy Correo module contract
  registrarCorreo: vi.fn(async () => true), // english-check-ignore: legacy Correo module contract
  correosRegistrados: vi.fn(async () => new Set<string>()), // english-check-ignore: legacy Correo module contract
  marcarSincronizado: vi.fn(async () => undefined), // english-check-ignore: legacy Correo module contract
  forgetMail: vi.fn(async () => undefined),
}));
vi.mock('../db', () => db);

import { readCorreoConfig } from '../config';
import { limpiarTokensApp } from '../graph';
import { reiniciarBuzonSimulado } from '../mock';
import { enviarNuevo, limpiarRecientes, linkSentThread, readThreadReplies, type CorreoDeps } from '../service'; // english-check-ignore: legacy Correo module contract
import type { AccesoCorreo } from '../db';
import type { ArchivoAdjunto } from '../types';

const graphEnv = {
  CORREO_MODO: 'graph', // english-check-ignore: legacy Correo module contract
  CORREO_INQUILINOS: 'gss', // english-check-ignore: legacy Correo module contract
  CORREO_GSS_TENANT_ID: '3409fd29-f351-4a98-8ef4-d98c8874a836', // english-check-ignore: legacy Correo module contract
  CORREO_GSS_CLIENT_ID: '28c47cc5-342a-4781-909e-d234db1bb993', // english-check-ignore: legacy Correo module contract
  CORREO_GSS_CLIENT_SECRET: 'test-secret', // english-check-ignore: legacy Correo module contract
  CORREO_GSS_DOMINIOS: 'gsslatam.com', // english-check-ignore: legacy Correo module contract
};
const BASE = 'https://graph.microsoft.com/v1.0/users/laura%40gsslatam.com';
const me: AccesoCorreo = {
  idUser: 'op1',
  nombre: 'Laura',
  email: 'laura@gsslatam.com',
  empresas: [{ idCompany: 1, companyName: 'GSS' }],
  empresasSolicitud: [{ idCompany: 1, companyName: 'GSS' }], // english-check-ignore: legacy Correo module contract
};

function deps(env: Record<string, string> = { CORREO_MODO: 'mock' }, extra: Partial<CorreoDeps> = {}): CorreoDeps { // english-check-ignore: legacy Correo module contract
  return {
    db: {} as never,
    cfg: readCorreoConfig(env),
    kronos: {} as never,
    crearSolicitud: vi.fn() as never, // english-check-ignore: legacy Correo module contract
    notificarNueva: vi.fn(), // english-check-ignore: legacy Correo module contract
    subirAdjuntos: vi.fn() as never, // english-check-ignore: legacy Correo module contract
    dominiosGrupo: ['gsslatam.com'], // english-check-ignore: legacy Correo module contract
    ...extra,
  };
}

const mail = {
  para: ['reporter@external.com'], // english-check-ignore: legacy Correo module contract
  cc: [] as string[],
  cco: [] as string[],
  asunto: 'Hemos recibido su reporte #10',
  texto: 'Hola',
  adjuntos: [] as ArchivoAdjunto[], // english-check-ignore: legacy Correo module contract
  ip: null,
  trackThread: true,
};

beforeEach(() => {
  vi.clearAllMocks();
  reiniciarBuzonSimulado();
  limpiarTokensApp();
  limpiarRecientes();
});

describe('case e-mail threads', () => {
  it('Graph: a tracked mail goes through a draft and returns its thread ids', async () => {
    const calls: string[] = [];
    const f = vi.fn(async (url: string, init: RequestInit = {}) => {
      if (url.includes('login.microsoftonline.com')) return new Response(JSON.stringify({ access_token: 'APP', expires_in: 3600 }), { status: 200 });
      calls.push(`${init.method} ${url}`);
      if (init.method === 'POST' && url === `${BASE}/messages`) {
        return new Response(JSON.stringify({ id: 'DRAFT-ID-0001AAAA', conversationId: 'CONV-1AAAA', internetMessageId: '<m1@x>' }), { status: 201 });
      }
      return new Response(null, { status: 202 });
    });
    const r = await enviarNuevo(deps(graphEnv, { fetchFn: f as unknown as typeof fetch }), me, mail);
    expect(calls).toEqual([`POST ${BASE}/messages`, `POST ${BASE}/messages/DRAFT-ID-0001AAAA/send`]);
    expect(r.sent).toEqual({ conversationId: 'CONV-1AAAA', internetMessageId: '<m1@x>' });
  });

  it('links the thread, marks the sent mail as own and hands over only replies from others', async () => {
    const d = deps();
    const { sent } = await enviarNuevo(d, me, mail);
    expect(sent?.conversationId).toBeTruthy();
    await linkSentThread(d, me, sent!, 9, mail.asunto);
    expect(db.vincularExistente).toHaveBeenCalledWith(d.db, expect.objectContaining({ idUser: 'op1', idRequest: 9, conversationId: sent!.conversationId }));
    expect(db.registrarCorreo).toHaveBeenCalledWith(d.db, expect.objectContaining({ idLink: 77, internetMessageId: sent!.internetMessageId, tipo: 'RESPUESTA' }));

    db.registrarCorreo.mockClear();
    const replies: Array<{ from: string; text: string }> = [];
    const r = await readThreadReplies(d, me, { idLink: 77, conversationId: sent!.conversationId, idRequest: 9 }, async (reply) => {
      replies.push({ from: reply.from.correo, text: reply.text });
    });
    expect(r).toEqual({ added: 1 });
    expect(replies).toEqual([{ from: 'reporter@external.com', text: expect.stringContaining('Gracias, recibido') }]);
    const kinds = (db.registrarCorreo.mock.calls as unknown as Array<[unknown, { tipo: string }]>).map((c) => c[1].tipo).sort();
    expect(kinds).toEqual(['NOTA', 'RESPUESTA']);
    expect(db.marcarSincronizado).toHaveBeenCalledWith(d.db, 77);
  });

  it('skips replies already registered and undoes the registration when storing fails', async () => {
    const d = deps();
    const { sent } = await enviarNuevo(d, me, mail);
    const link = { idLink: 77, conversationId: sent!.conversationId, idRequest: 9 };

    db.registrarCorreo.mockResolvedValue(false);
    const onReply = vi.fn(async () => undefined);
    expect(await readThreadReplies(d, me, link, onReply)).toEqual({ added: 0 });
    expect(onReply).not.toHaveBeenCalled();

    db.registrarCorreo.mockResolvedValue(true);
    await expect(
      readThreadReplies(d, me, link, async () => {
        throw new Error('db down');
      })
    ).rejects.toThrow('db down');
    expect(db.forgetMail).toHaveBeenCalledWith(d.db, 77, expect.stringContaining('reply'));
  });
});
