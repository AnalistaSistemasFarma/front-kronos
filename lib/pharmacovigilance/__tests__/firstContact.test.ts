import { describe, expect, it, vi } from 'vitest';
import type { NewEvent } from '../casesDb';
import { defaultAck, pickAckTemplate, receivedMessage, startFirstContact, withPolicyLink, type FirstContactDeps } from '../firstContact';
import { isSeriousClassification, summarize } from '../fields';

// First contact of a vigilance case (2026-12-21): the submission is the first interaction and the
// acknowledgement leaves from the company contact's mailbox with its thread linked.

const values = [
  { label: 'Clasificación inicial del reporte', value: 'Incidente serio' },
  { label: 'Nombre completo del reportante', value: 'Ana Pérez' },
  { label: 'Correo electrónico del reportante', value: 'ana@cliente.co' },
  { label: 'Nombre del producto (dispositivo médico)', value: 'Bomba elastomérica' },
  { label: 'Desenlace del paciente', value: 'Ninguno de los anteriores' },
];

function deps(over: Partial<FirstContactDeps> = {}) {
  const events: NewEvent[] = [];
  const d: FirstContactDeps = {
    mode: 'graph',
    loadContext: vi.fn(async () => ({ companyId: 3, company: 'ONELATAMPHARMA', consecutive: 'TV-1-26', receivedAt: '2026-12-21T15:00:00.000Z' })),
    contactOf: vi.fn(async () => ({ userId: 'u-daniel', name: 'Daniel Quiroga', email: 'daniel.quiroga@gsslatam.com' })),
    ackTemplate: vi.fn(async () => ({ id: 7, subject: 'Hemos recibido su reporte {{radicado}}', body: 'Hola {{reportante}}, firma {{responsable}}' })),
    sharedMailbox: vi.fn(async () => null),
    mailAccess: vi.fn(async () => ({ idUser: 'u-daniel', email: 'daniel.quiroga@gsslatam.com', nombre: 'Daniel Quiroga' }) as never),
    privacyPolicyUrl: vi.fn(() => null),
    send: vi.fn(async () => ({ conversationId: 'conv-1', internetMessageId: '<m1>' })),
    link: vi.fn(async () => undefined),
    record: vi.fn(async (e: NewEvent) => {
      events.push(e);
    }),
    ...over,
  };
  return { d, events };
}

describe('startFirstContact', () => {
  it('stores the submission first and then the acknowledgement e-mail with its thread linked', async () => {
    const { d, events } = deps();
    const r = await startFirstContact({ requestId: 10, program: 'technovigilance', values }, d);
    expect(r).toEqual({ acknowledged: true, reason: null });
    expect(events.map((e) => e.type)).toEqual(['received', 'email_out']);
    expect(events[0]).toMatchObject({ visibility: 'reporter', channel: 'web', userName: 'Ana Pérez' });
    expect(events[0].message).toContain('Clasificación inicial del reportante: Incidente serio');
    expect(events[1]).toMatchObject({
      channel: 'email',
      visibility: 'reporter',
      emailTo: 'ana@cliente.co',
      emailSubject: 'Hemos recibido su reporte TV-1-26',
      templateId: 7,
      userName: 'Daniel Quiroga',
    });
    expect(events[1].message).toBe('Hola Ana Pérez, firma Daniel Quiroga');
    expect(d.send).toHaveBeenCalledWith(expect.anything(), { to: 'ana@cliente.co', subject: 'Hemos recibido su reporte TV-1-26', text: 'Hola Ana Pérez, firma Daniel Quiroga' });
    expect(d.link).toHaveBeenCalledWith(expect.anything(), { conversationId: 'conv-1', internetMessageId: '<m1>' }, 10, 'Hemos recibido su reporte TV-1-26');
  });

  it('sends from the shared mailbox of the program when there is one, even if the contact has no Correo', async () => {
    const shared = { idUser: 'u-daniel', email: 'tecnovigilancia@olp.com', nombre: 'Daniel Quiroga' } as never;
    const { d, events } = deps({ sharedMailbox: vi.fn(async () => shared), mailAccess: vi.fn(async () => null) });
    const r = await startFirstContact({ requestId: 10, program: 'technovigilance', values }, d);
    expect(r.acknowledged).toBe(true);
    expect(d.sharedMailbox).toHaveBeenCalledWith(3, 'technovigilance', expect.objectContaining({ userId: 'u-daniel' }));
    expect(d.mailAccess).not.toHaveBeenCalled();
    expect(d.send).toHaveBeenCalledWith(shared, expect.anything());
    expect(d.link).toHaveBeenCalledWith(shared, expect.anything(), 10, expect.any(String));
    expect(events[1].type).toBe('email_out');
  });

  it('retries from the contact mailbox when the shared mailbox fails, with an internal note', async () => {
    const shared = { idUser: 'u-daniel', email: 'tecnovigilancia@olp.com', nombre: 'Daniel Quiroga' } as never;
    const send = vi.fn(async (access: { email: string }) => {
      if (access.email === 'tecnovigilancia@olp.com') throw new Error('Graph 403');
      return { conversationId: 'conv-2', internetMessageId: '<m2>' };
    });
    const { d, events } = deps({ sharedMailbox: vi.fn(async () => shared), send: send as never });
    const r = await startFirstContact({ requestId: 10, program: 'technovigilance', values }, d);
    expect(r).toEqual({ acknowledged: true, reason: null });
    expect(send).toHaveBeenCalledTimes(2);
    expect(d.link).toHaveBeenCalledWith(expect.objectContaining({ email: 'daniel.quiroga@gsslatam.com' }), expect.anything(), 10, expect.any(String));
    expect(events.map((e) => e.type)).toEqual(['received', 'note', 'email_out']);
    expect(events[1]).toMatchObject({ visibility: 'internal' });
    expect(events[1].message).toContain('tecnovigilancia@olp.com');
    expect(events[1].message).toContain('Graph 403');
  });

  it('leaves an internal note with both reasons when the shared and the contact mailboxes fail', async () => {
    const shared = { idUser: 'u-daniel', email: 'tecnovigilancia@olp.com', nombre: 'Daniel Quiroga' } as never;
    const send = vi
      .fn()
      .mockRejectedValueOnce(new Error('Graph 403'))
      .mockRejectedValueOnce(new Error('Graph 500'));
    const { d, events } = deps({ sharedMailbox: vi.fn(async () => shared), send });
    const r = await startFirstContact({ requestId: 10, program: 'technovigilance', values }, d);
    expect(r.acknowledged).toBe(false);
    expect(events.map((e) => e.type)).toEqual(['received', 'note']);
    expect(events[1].message).toContain('Graph 403');
    expect(events[1].message).toContain('Graph 500');
  });

  it('skips when the shared mailbox fails and the contact has no Correo', async () => {
    const shared = { idUser: 'u-daniel', email: 'tecnovigilancia@olp.com', nombre: 'Daniel Quiroga' } as never;
    const { d, events } = deps({
      sharedMailbox: vi.fn(async () => shared),
      mailAccess: vi.fn(async () => null),
      send: vi.fn(async () => Promise.reject(new Error('Graph 403'))),
    });
    const r = await startFirstContact({ requestId: 10, program: 'technovigilance', values }, d);
    expect(r.acknowledged).toBe(false);
    expect(d.send).toHaveBeenCalledTimes(1);
    expect(events.map((e) => e.type)).toEqual(['received', 'note']);
    expect(events[1].message).toContain('Graph 403');
  });

  it('ends the acknowledgement with the personal-data policy link of the company', async () => {
    const url = 'https://kronos.example/pharmacovigilance/policies/olp.pdf';
    const { d, events } = deps({ privacyPolicyUrl: vi.fn(() => url) });
    await startFirstContact({ requestId: 10, program: 'technovigilance', values }, d);
    expect(d.privacyPolicyUrl).toHaveBeenCalledWith('ONELATAMPHARMA');
    expect(events[1].message).toBe(`Hola Ana Pérez, firma Daniel Quiroga\n\nPuede consultar nuestra política de tratamiento de datos personales aquí: ${url}`);
    expect(withPolicyLink(`ver ${url}`, url)).toBe(`ver ${url}`);
    expect(withPolicyLink('texto', null)).toBe('texto');
  });

  it('uses the default acknowledgement when the company has no template', async () => {
    const { d, events } = deps({ ackTemplate: vi.fn(async () => null) });
    await startFirstContact({ requestId: 10, program: 'pharmacovigilance', values }, d);
    expect(events[1].emailSubject).toBe('Hemos recibido su reporte de farmacovigilancia TV-1-26');
    expect(events[1].templateId).toBeNull();
  });

  it.each([
    ['no reporter e-mail', { values: values.filter((v) => !v.label.startsWith('Correo')) }, {}, 'correo válido'],
    ['Correo off', {}, { mode: 'off' as const }, 'no está habilitado'],
    ['no company contact', {}, { contactOf: vi.fn(async () => null) }, 'no tiene responsable'],
    ['contact without Correo', {}, { mailAccess: vi.fn(async () => null) }, 'no tiene el módulo Correo'],
    ['send failure', {}, { send: vi.fn(async () => Promise.reject(new Error('Graph 403'))) }, 'Graph 403'],
  ])('leaves an internal note when the acknowledgement cannot be sent (%s)', async (_name, input, over, reason) => {
    const { d, events } = deps(over);
    const r = await startFirstContact({ requestId: 10, program: 'technovigilance', values, ...input }, d);
    expect(r.acknowledged).toBe(false);
    expect(events[0].type).toBe('received');
    expect(events[1]).toMatchObject({ type: 'note', visibility: 'internal' });
    expect(events[1].message).toContain(reason);
    expect(events).toHaveLength(2);
  });

  it('keeps the acknowledgement in the history even if the thread link fails', async () => {
    const { d, events } = deps({ link: vi.fn(async () => Promise.reject(new Error('db'))) });
    const spy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const r = await startFirstContact({ requestId: 10, program: 'technovigilance', values }, d);
    spy.mockRestore();
    expect(r.acknowledged).toBe(true);
    expect(events[1].type).toBe('email_out');
  });
});

describe('helpers', () => {
  it('writes the first interaction without clinical narrative', () => {
    const text = receivedMessage('pharmacovigilance', [...values, { label: 'Descripción detallada', value: 'secreto clínico' }]);
    expect(text).toContain('Reportante: Ana Pérez · ana@cliente.co');
    expect(text).not.toContain('secreto clínico');
  });

  it('picks the acknowledgement template of the program, then the shared one', () => {
    const t = [
      { name: 'Cierre del caso', program: null },
      { name: 'Acuse de recibo', program: null },
      { name: 'Acuse de recibo (tecnovigilancia)', program: 'technovigilance' },
    ];
    expect(pickAckTemplate(t, 'technovigilance')?.name).toBe('Acuse de recibo (tecnovigilancia)');
    expect(pickAckTemplate(t, 'pharmacovigilance')?.name).toBe('Acuse de recibo');
    expect(pickAckTemplate([{ name: 'Otra', program: null }], 'pharmacovigilance')).toBeNull();
    expect(defaultAck('technovigilance').subject).toContain('tecnovigilancia');
  });
});

describe('initial classification', () => {
  it('«Evento serio» and «Incidente serio» flag a possible serious case; the rest do not', () => {
    expect(isSeriousClassification('Evento serio')).toBe(true);
    expect(isSeriousClassification('Incidente serio')).toBe(true);
    expect(isSeriousClassification('Evento no serio')).toBe(false);
    expect(isSeriousClassification('Incidente no serio')).toBe(false);
    expect(isSeriousClassification('Pendiente por clasificar')).toBe(false);
    expect(summarize(values)).toMatchObject({ serious: true, seriousness: 'Incidente serio' });
    expect(summarize([{ label: 'Clasificación inicial del reporte', value: 'Evento no serio' }]).serious).toBe(false);
  });
});
