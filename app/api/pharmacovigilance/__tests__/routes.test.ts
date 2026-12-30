import { beforeEach, describe, expect, it, vi } from 'vitest';

// Pharmacovigilance module routes: session, module subprocess per company, SQL filters,
// case actions, e-mail through the Correo module and the dossier. Session, permission,
// SQL, Correo and the PDF renderer are mocked.

const m = vi.hoisted(() => ({
  getServerSession: vi.fn(),
  getPharmacovigilanceCompanyIds: vi.fn(),
  getPharmacovigilanceManageCompanyIds: vi.fn(),
  pharmacovigilanceRequestCompany: vi.fn(),
  vigilanceRequestOf: vi.fn(),
  query: vi.fn(),
  input: vi.fn(),
  withMssqlPool: vi.fn(),
  recordEvent: vi.fn(),
  mailContext: vi.fn(),
  sendNewMail: vi.fn(),
  linkSentThread: vi.fn(),
  readThreadReplies: vi.fn(),
  threadLinksOfRequest: vi.fn(),
  getMailAccess: vi.fn(),
  findUser: vi.fn(),
  mailMode: vi.fn(),
  mailSendOff: vi.fn(),
  htmlToPdf: vi.fn(),
  loadProgramMailbox: vi.fn(),
  findProgramMailbox: vi.fn(),
  mailRateLimit: vi.fn(),
}));

vi.mock('next-auth', () => ({ getServerSession: m.getServerSession }));
vi.mock('../../auth/[...nextauth]/route', () => ({ authOptions: {} }));
vi.mock('../../../../lib/prisma', () => ({ prisma: { user: { findFirst: m.findUser } } }));
vi.mock('../../../../lib/mssqlPool', () => ({
  sql: { Int: 'INT', Date: 'DATE', Bit: 'BIT', NVarChar: () => 'NVARCHAR', MAX: -1 },
  withMssqlPool: m.withMssqlPool,
}));
vi.mock('../../../../lib/pharmacovigilance/access', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../../lib/pharmacovigilance/access')>();
  return {
    ...actual,
    getPharmacovigilanceCompanyIds: m.getPharmacovigilanceCompanyIds,
    getPharmacovigilanceManageCompanyIds: m.getPharmacovigilanceManageCompanyIds,
    pharmacovigilanceRequestCompany: m.pharmacovigilanceRequestCompany,
    vigilanceRequestOf: m.vigilanceRequestOf,
    getAnyVigilanceCompanyIds: (email: string) => m.getPharmacovigilanceCompanyIds(email),
  };
});
vi.mock('../../../../lib/pharmacovigilance/casesDb', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../../lib/pharmacovigilance/casesDb')>();
  return { ...actual, recordEvent: m.recordEvent };
});
vi.mock('../../correo/_lib/context', () => ({ getCorreoContext: m.mailContext, mailRateLimit: m.mailRateLimit })); // english-check-ignore: existing Correo module export
vi.mock('../../../../lib/pharmacovigilance/mailbox', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../../lib/pharmacovigilance/mailbox')>();
  return { ...actual, loadProgramMailbox: m.loadProgramMailbox, findProgramMailbox: m.findProgramMailbox };
});
vi.mock('../../../../lib/correo/service', () => ({
  enviarNuevo: m.sendNewMail, // english-check-ignore: existing Correo module export
  linkSentThread: m.linkSentThread,
  readThreadReplies: m.readThreadReplies,
}));
vi.mock('../../../../lib/correo/db', () => ({ threadLinksOfRequest: m.threadLinksOfRequest, getCorreoAccess: m.getMailAccess })); // english-check-ignore: legacy Correo module contract
// Send capability: on unless a test calls m.mailSendOff.mockReturnValue(true) (read-only tenant).
const mailCfg = () => ({ modo: m.mailMode(), envioHabilitado: m.mailSendOff() !== true, inquilinos: [] }); // english-check-ignore: existing Correo configuration fields
vi.mock('../../../../lib/correo/runtime', () => ({ correoDeps: () => ({ db: {}, cfg: mailCfg() }) })); // english-check-ignore: legacy Correo module contract
vi.mock('../../../../lib/correo/errors', () => ({ isCorreoError: () => false })); // english-check-ignore: existing Correo module export
vi.mock('../../../../lib/sgc/pdf/render', () => ({ htmlToPdf: m.htmlToPdf }));

import { GET as listGET } from '../requests/route';
import { GET as detailGET } from '../requests/[id]/route';
import { POST as eventsPOST } from '../requests/[id]/events/route';
import { POST as emailPOST } from '../requests/[id]/email/route';
import { GET as dossierGET } from '../requests/[id]/dossier/route';
import { POST as repliesPOST } from '../requests/[id]/replies/route';
import { POST as templatesPOST } from '../templates/route';

const pool = { request: () => ({ input: m.input, query: m.query }) };
const params = (id: string) => ({ params: Promise.resolve({ id }) });
const json = (url: string, body: unknown) =>
  new Request(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

beforeEach(() => {
  for (const fn of Object.values(m)) fn.mockReset();
  m.getServerSession.mockResolvedValue({ user: { email: 'ana@gsslatam.com', id: 'u1', name: 'Ana' } });
  m.getPharmacovigilanceCompanyIds.mockResolvedValue([1, 4]);
  m.getPharmacovigilanceManageCompanyIds.mockResolvedValue([]);
  m.input.mockImplementation(() => ({ input: m.input, query: m.query }));
  m.withMssqlPool.mockImplementation((fn: (p: typeof pool) => unknown) => fn(pool));
  m.recordEvent.mockResolvedValue(10);
  // Tests set the company with pharmacovigilanceRequestCompany; the program defaults to pharmacovigilance.
  m.vigilanceRequestOf.mockImplementation(async () => {
    const companyId = await m.pharmacovigilanceRequestCompany();
    return companyId == null ? null : { companyId, program: 'pharmacovigilance' };
  });
});

const listReq = (qs = '') => new Request(`http://x/api/pharmacovigilance/requests${qs}`);
const detail = (id: string) => detailGET(new Request(`http://x/api/pharmacovigilance/requests/${id}`), params(id));

const HEADER = {
  id: 7,
  consecutive: 'FV-1-26',
  company: 'ONELATAMPHARMA ',
  id_company: 1,
  process: 'Reporte',
  subject_request: 'S',
  created_at: new Date('2026-12-11T15:34:00Z'),
  status_req: 1,
  status: 'Abierto',
  resolution: null,
  date_resolution: null,
};

/** Query answers of loadCaseDetail + listTemplates, in call order. */
function mockDetailQueries(extra: { recordset: unknown[] }[] = []) {
  m.query
    .mockResolvedValueOnce({ recordset: [HEADER] })
    .mockResolvedValueOnce({
      recordset: [
        { field_label: 'Iniciales del paciente', display_order: 2, value: 'J.P.' },
        { field_label: 'Correo electrónico del reportante', display_order: 31, value: 'rep@x.co' },
      ],
    })
    .mockResolvedValueOnce({ recordset: [] })
    .mockResolvedValueOnce({ recordset: [{ id_request_general: 7, status_key: 'investigating', classification: 'serious', updated_at: new Date() }] })
    .mockResolvedValueOnce({ recordset: [] });
  for (const e of extra) m.query.mockResolvedValueOnce(e);
}

describe('GET /api/pharmacovigilance/requests', () => {
  it('401 without session and 403 without the subprocess, without touching the database', async () => {
    m.getServerSession.mockResolvedValue(null);
    expect((await listGET(listReq())).status).toBe(401);
    m.getServerSession.mockResolvedValue({ user: { email: 'ana@gsslatam.com' } });
    m.getPharmacovigilanceCompanyIds.mockResolvedValue([]);
    expect((await listGET(listReq())).status).toBe(403);
    expect(m.withMssqlPool).not.toHaveBeenCalled();
  });

  it('403 when asking for a company outside the grant', async () => {
    expect((await listGET(listReq('?company=9'))).status).toBe(403);
    expect(m.withMssqlPool).not.toHaveBeenCalled();
  });

  it('technovigilance inbox: checks that program subprocess and keeps only its categories', async () => {
    m.getPharmacovigilanceCompanyIds.mockImplementation(async (_e: string, program: string) => (program === 'technovigilance' ? [3] : []));
    m.query.mockResolvedValueOnce({ recordset: [{ id_company: 3, company: 'ONELATAMPHARMA' }] }).mockResolvedValueOnce({ recordset: [] });
    const res = await listGET(listReq('?program=technovigilance'));
    expect(res.status).toBe(200);
    expect((await res.json()).program).toBe('technovigilance');
    const baseSql = String(m.query.mock.calls[1][0]);
    expect(baseSql).toContain("pvx.module_key = 'technovigilance'");
    expect(baseSql).not.toContain("pvx.module_key = 'pharmacovigilance'");
    // Without the technovigilance subprocess the pharmacovigilance one is not enough.
    m.getPharmacovigilanceCompanyIds.mockImplementation(async (_e: string, program: string) => (program === 'pharmacovigilance' ? [3] : []));
    expect((await listGET(listReq('?program=technovigilance'))).status).toBe(403);
  });

  it('limits the query to the granted companies, adds the case status and the dashboard', async () => {
    const created = new Date();
    m.query
      .mockResolvedValueOnce({ recordset: [{ id_company: 1, company: 'FARMALOGICA S.A.' }] })
      .mockResolvedValueOnce({
        recordset: [
          { id: 7, consecutive: null, id_company: 1, company: 'FARMALOGICA S.A.', process: 'Reporte', created_at: created, status_req: 1, status: 'Abierto', owners: 'Ana' },
          { id: 8, consecutive: null, id_company: 1, company: 'FARMALOGICA S.A.', process: 'Reporte', created_at: created, status_req: 1, status: 'Abierto', owners: 'Ana' },
          { id: 9, consecutive: null, id_company: 1, company: 'FARMALOGICA S.A.', process: 'Reporte', created_at: created, status_req: 1, status: 'Abierto', owners: 'Ana' },
        ],
      })
      .mockResolvedValueOnce({
        recordset: [
          { id_request_general: 7, field_label: '¿Es un evento serio?', display_order: 12, value: 'Causa la muerte' },
          { id_request_general: 8, field_label: '¿Es un evento serio?', display_order: 12, value: 'No' },
        ],
      })
      .mockResolvedValueOnce({ recordset: [{ id_request_general: 9, status_key: 'closed_invalid', classification: 'non_serious', updated_at: new Date() }] });

    const res = await listGET(listReq());
    expect(res.status).toBe(200);
    const body = await res.json();
    const baseSql = String(m.query.mock.calls[1][0]);
    expect(baseSql).toContain('AND rg.id_company IN (@pvCompany0, @pvCompany1)');
    expect(baseSql).toContain("pvx.module_key = 'pharmacovigilance'");
    // Open cases only (9 is closed), serious first.
    expect(body.rows.map((r: { id: number }) => r.id)).toEqual([7, 8]);
    expect(body.rows[0].caseStatusLabel).toBe('Recibido');
    expect(body.counts).toMatchObject({ open: 2, seriousOpen: 1, closed: 1, total: 3 });
    expect(body.dashboard.byStatus).toMatchObject({ received: 2, closed_invalid: 1 });
    expect(body.dashboard.byMonth).toHaveLength(12);
  });

  it('filters by one case status', async () => {
    m.query
      .mockResolvedValueOnce({ recordset: [] })
      .mockResolvedValueOnce({
        recordset: [{ id: 9, consecutive: null, id_company: 1, company: 'F', process: 'R', created_at: new Date(), status_req: 1, status: 'Abierto', owners: null }],
      })
      .mockResolvedValueOnce({ recordset: [] })
      .mockResolvedValueOnce({ recordset: [{ id_request_general: 9, status_key: 'closed_invalid', classification: 'unclassified', updated_at: new Date() }] });
    const body = await (await listGET(listReq('?status=all&caseStatus=closed_invalid'))).json();
    expect(body.rows.map((r: { id: number }) => r.id)).toEqual([9]);
  });
});

describe('GET /api/pharmacovigilance/requests/[id]', () => {
  it('401 without session, 403 without subprocess and 400 for a bad id', async () => {
    m.getServerSession.mockResolvedValue(null);
    expect((await detail('7')).status).toBe(401);
    m.getServerSession.mockResolvedValue({ user: { email: 'ana@gsslatam.com' } });
    m.getPharmacovigilanceCompanyIds.mockResolvedValue([]);
    expect((await detail('7')).status).toBe(403);
    m.getPharmacovigilanceCompanyIds.mockResolvedValue([1]);
    expect((await detail('abc')).status).toBe(400);
  });

  it('404 when the request is not part of the module and 403 for another company', async () => {
    m.pharmacovigilanceRequestCompany.mockResolvedValue(null);
    expect((await detail('7')).status).toBe(404);
    m.pharmacovigilanceRequestCompany.mockResolvedValue(9);
    expect((await detail('7')).status).toBe(403);
    expect(m.query).not.toHaveBeenCalled();
  });

  it('200 with sections, case status, history with the reception and the reporter', async () => {
    m.pharmacovigilanceRequestCompany.mockResolvedValue(1);
    mockDetailQueries([
      { recordset: [{ id: 3, id_company: null, name: 'Acuse', subject: 'S', body: 'B', status_key: null, active: true, display_order: 0 }] },
      {
        recordset: [
          { id_company: 1, id_user: 'dq', name: 'Daniel Quiroga', email: 'daniel.quiroga@gsslatam.com' },
        ],
      },
    ]);
    const res = await detail('7');
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.request.company).toBe('ONELATAMPHARMA');
    // Stored in Colombia time: 15:34 local = 20:34 UTC.
    expect(body.request.createdAt).toBe('2026-12-11T20:34:00.000Z');
    expect(body.case).toEqual({ status: 'investigating', classification: 'serious', available: true });
    expect(body.events[0]).toMatchObject({ type: 'received', visibility: 'reporter' });
    expect(body.reporter.email).toBe('rep@x.co');
    expect(body.responsible).toEqual({
      name: 'Daniel Quiroga',
      email: 'daniel.quiroga@gsslatam.com',
      userId: 'dq',
    });
    expect(body.canManage).toBe(false);
    expect(body.templates).toHaveLength(1);
  });
});

describe('POST /api/pharmacovigilance/requests/[id]/events', () => {
  const post = (body: unknown) => eventsPOST(json('http://x/e', body), params('7'));

  it('validates the action before touching the database', async () => {
    expect((await post({ action: 'status', statusKey: 'nope' })).status).toBe(400);
    expect((await post({ action: 'note', message: '  ' })).status).toBe(400);
    expect((await post({ action: 'email_in', message: 'x', emailFrom: 'not-an-email' })).status).toBe(400);
    expect((await post({ action: 'drop' })).status).toBe(400);
    expect(m.recordEvent).not.toHaveBeenCalled();
  });

  it('403 for a case of another company', async () => {
    m.pharmacovigilanceRequestCompany.mockResolvedValue(9);
    expect((await post({ action: 'note', message: 'x' })).status).toBe(403);
    expect(m.recordEvent).not.toHaveBeenCalled();
  });

  it('403 for a user who can view the case but not manage it', async () => {
    m.pharmacovigilanceRequestCompany.mockResolvedValue(1);
    const res = await post({ action: 'note', message: 'x' });
    expect(res.status).toBe(403);
    expect((await res.json()).error).toMatch(/Gestionar/);
    expect(m.recordEvent).not.toHaveBeenCalled();
  });

  it('stores a status change and a reply received by e-mail', async () => {
    m.pharmacovigilanceRequestCompany.mockResolvedValue(1);
    m.getPharmacovigilanceManageCompanyIds.mockResolvedValue([1]);
    expect((await post({ action: 'status', statusKey: 'investigating', message: 'Revisando', visibility: 'reporter' })).status).toBe(201);
    expect(m.recordEvent.mock.calls[0][1]).toMatchObject({ requestId: 7, type: 'status', statusKey: 'investigating', visibility: 'reporter', userName: 'Ana' });
    expect((await post({ action: 'email_in', message: 'Adjunto la foto', emailFrom: 'rep@x.co' })).status).toBe(201);
    expect(m.recordEvent.mock.calls[1][1]).toMatchObject({ type: 'email_in', channel: 'email', visibility: 'reporter', emailTo: 'rep@x.co' });
  });
});

describe('POST /api/pharmacovigilance/requests/[id]/email', () => {
  const post = (body: unknown) => emailPOST(json('http://x/m', body), params('7'));
  const ctx = { acceso: { email: 'ana@gsslatam.com', idUser: 'u1', nombre: 'Ana' }, deps: { get cfg() { return mailCfg(); } }, ip: null }; // english-check-ignore: Correo module context shape

  const box = { companyId: 1, company: 'ONELATAMPHARMA', program: 'pharmacovigilance', mailbox: 'farmacovigilancia@olp.com' };

  it('needs the Correo module when the program has no shared mailbox', async () => {
    m.mailContext.mockResolvedValue(new Response(null, { status: 403 }));
    m.pharmacovigilanceRequestCompany.mockResolvedValue(1);
    m.getPharmacovigilanceManageCompanyIds.mockResolvedValue([1]);
    const res = await post({ to: 'rep@x.co', subject: 'S', message: 'M' });
    expect(res.status).toBe(403);
    expect((await res.json()).error).toMatch(/módulo Correo/);
    expect(m.sendNewMail).not.toHaveBeenCalled();
  });

  it('sends from the shared mailbox of the program even without the personal Correo module', async () => {
    m.mailContext.mockResolvedValue(new Response(null, { status: 403 }));
    m.pharmacovigilanceRequestCompany.mockResolvedValue(1);
    m.getPharmacovigilanceManageCompanyIds.mockResolvedValue([1]);
    m.loadProgramMailbox.mockResolvedValue(box);
    m.findUser.mockResolvedValue({ id: 'u1', name: 'Ana' });
    m.mailRateLimit.mockReturnValue(null);
    const sent = { conversationId: 'CONV1', internetMessageId: '<m1@x>' };
    m.sendNewMail.mockResolvedValue({ destinatarios: 1, sent }); // english-check-ignore: Correo module contract
    const res = await post({ to: 'rep@x.co', subject: 'S', message: 'M' });
    expect(res.status).toBe(201);
    const access = m.sendNewMail.mock.calls[0][1];
    expect(access).toMatchObject({ idUser: 'u1', email: 'farmacovigilancia@olp.com' });
    expect(m.mailRateLimit).toHaveBeenCalledWith('envio', 'u1');
    expect(m.linkSentThread.mock.calls[0][1]).toMatchObject({ email: 'farmacovigilancia@olp.com' });
    expect(m.recordEvent.mock.calls[0][1]).toMatchObject({ type: 'email_out', userId: 'u1', userName: 'Ana' });
  });

  it('ignores a shared mailbox that cannot send yet and writes from the personal mailbox', async () => {
    m.mailContext.mockResolvedValue(ctx);
    m.mailSendOff.mockReturnValue(true);
    m.pharmacovigilanceRequestCompany.mockResolvedValue(1);
    m.getPharmacovigilanceManageCompanyIds.mockResolvedValue([1]);
    m.loadProgramMailbox.mockResolvedValue(box);
    m.sendNewMail.mockResolvedValue({ destinatarios: 1, sent: null }); // english-check-ignore: Correo module contract
    const res = await post({ to: 'rep@x.co', subject: 'S', message: 'M' });
    expect(res.status).toBe(201);
    expect(m.sendNewMail.mock.calls[0][1]).toMatchObject({ email: 'ana@gsslatam.com' });
  });

  it('without the personal Correo module, a shared mailbox that cannot send is not used', async () => {
    m.mailContext.mockResolvedValue(new Response(null, { status: 403 }));
    m.mailSendOff.mockReturnValue(true);
    m.pharmacovigilanceRequestCompany.mockResolvedValue(1);
    m.getPharmacovigilanceManageCompanyIds.mockResolvedValue([1]);
    m.loadProgramMailbox.mockResolvedValue(box);
    const res = await post({ to: 'rep@x.co', subject: 'S', message: 'M' });
    expect(res.status).toBe(403);
    expect(m.sendNewMail).not.toHaveBeenCalled();
  });

  it('does not use the shared mailbox for someone who cannot manage the case', async () => {
    m.mailContext.mockResolvedValue(new Response(null, { status: 403 }));
    m.pharmacovigilanceRequestCompany.mockResolvedValue(1);
    m.loadProgramMailbox.mockResolvedValue(box);
    expect((await post({ to: 'rep@x.co', subject: 'S', message: 'M' })).status).toBe(403);
    expect(m.loadProgramMailbox).not.toHaveBeenCalled();
    expect(m.sendNewMail).not.toHaveBeenCalled();
  });

  it('validates the e-mail before sending', async () => {
    m.mailContext.mockResolvedValue(ctx);
    expect((await post({ to: 'x', subject: 'S', message: 'M' })).status).toBe(400);
    expect((await post({ to: 'rep@x.co', subject: '', message: 'M' })).status).toBe(400);
    expect((await post({ to: 'rep@x.co', subject: 'S', message: 'M', statusKey: 'nope' })).status).toBe(400);
    expect(m.sendNewMail).not.toHaveBeenCalled();
  });

  it('does not send for a case of another company', async () => {
    m.mailContext.mockResolvedValue(ctx);
    m.pharmacovigilanceRequestCompany.mockResolvedValue(9);
    expect((await post({ to: 'rep@x.co', subject: 'S', message: 'M' })).status).toBe(403);
    expect(m.sendNewMail).not.toHaveBeenCalled();
  });

  it('does not send for a user who can view the case but not manage it', async () => {
    m.mailContext.mockResolvedValue(ctx);
    m.pharmacovigilanceRequestCompany.mockResolvedValue(1);
    expect((await post({ to: 'rep@x.co', subject: 'S', message: 'M' })).status).toBe(403);
    expect(m.sendNewMail).not.toHaveBeenCalled();
  });

  it('sends from the session mailbox and stores the e-mail in the history', async () => {
    m.mailContext.mockResolvedValue(ctx);
    m.pharmacovigilanceRequestCompany.mockResolvedValue(1);
    m.getPharmacovigilanceManageCompanyIds.mockResolvedValue([1]);
    const res = await post({ to: 'rep@x.co', subject: 'Su reporte', message: 'Hola', templateId: 3, statusKey: 'info_requested' });
    expect(res.status).toBe(201);
    expect(m.sendNewMail.mock.calls[0][2]).toMatchObject({ para: ['rep@x.co'], asunto: 'Su reporte', texto: 'Hola' }); // english-check-ignore: Correo module contract
    expect(m.recordEvent.mock.calls[0][1]).toMatchObject({ type: 'email_out', channel: 'email', statusKey: 'info_requested', templateId: 3 });
  });

  it('reports a sent e-mail even when the history cannot store it', async () => {
    m.mailContext.mockResolvedValue(ctx);
    m.pharmacovigilanceRequestCompany.mockResolvedValue(1);
    m.getPharmacovigilanceManageCompanyIds.mockResolvedValue([1]);
    m.recordEvent.mockRejectedValue(new Error('db down'));
    const res = await post({ to: 'rep@x.co', subject: 'S', message: 'M' });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ ok: true, stored: false });
  });

  it('links the sent thread to the request to read the replies later', async () => {
    m.mailContext.mockResolvedValue(ctx);
    m.pharmacovigilanceRequestCompany.mockResolvedValue(1);
    m.getPharmacovigilanceManageCompanyIds.mockResolvedValue([1]);
    const sent = { conversationId: 'CONV1', internetMessageId: '<m1@x>' };
    m.sendNewMail.mockResolvedValue({ destinatarios: 1, sent }); // english-check-ignore: Correo module contract
    const res = await post({ to: 'rep@x.co', subject: 'S', message: 'M' });
    expect(res.status).toBe(201);
    expect(m.sendNewMail.mock.calls[0][2]).toMatchObject({ trackThread: true });
    expect(m.linkSentThread).toHaveBeenCalledWith(ctx.deps, ctx.acceso, sent, 7, 'S');
    expect(await res.json()).toMatchObject({ replyTracking: true });
  });

  it('still reports the e-mail as sent when the thread cannot be linked', async () => {
    m.mailContext.mockResolvedValue(ctx);
    m.pharmacovigilanceRequestCompany.mockResolvedValue(1);
    m.getPharmacovigilanceManageCompanyIds.mockResolvedValue([1]);
    m.sendNewMail.mockResolvedValue({ destinatarios: 1, sent: { conversationId: 'C', internetMessageId: null } }); // english-check-ignore: Correo module contract
    m.linkSentThread.mockRejectedValue(new Error('duplicate'));
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const res = await post({ to: 'rep@x.co', subject: 'S', message: 'M' });
    expect(res.status).toBe(201);
    expect(await res.json()).toMatchObject({ stored: true, replyTracking: false });
  });
});

describe('POST /api/pharmacovigilance/requests/[id]/replies', () => {
  let requestNo = 900;
  const post = (id: string, body: unknown = { force: true }) => repliesPOST(json('http://x/r', body), params(id));

  it('needs a session and access to the case', async () => {
    m.getServerSession.mockResolvedValue(null);
    expect((await post('7')).status).toBe(401);
    m.getServerSession.mockResolvedValue({ user: { email: 'ana@gsslatam.com' } });
    m.pharmacovigilanceRequestCompany.mockResolvedValue(9);
    expect((await post('7')).status).toBe(403);
    expect(m.threadLinksOfRequest).not.toHaveBeenCalled();
  });

  it('says so when the Correo module is off here', async () => {
    m.pharmacovigilanceRequestCompany.mockResolvedValue(1);
    m.mailMode.mockReturnValue('off');
    const res = await post(String(++requestNo));
    expect(await res.json()).toMatchObject({ added: 0, unavailable: true });
  });

  it("reads each thread from its owner's mailbox and stores the replies as case events", async () => {
    m.pharmacovigilanceRequestCompany.mockResolvedValue(1);
    m.mailMode.mockReturnValue('graph');
    const rid = ++requestNo;
    m.threadLinksOfRequest.mockResolvedValue([{ idLink: 1, idUser: 'owner', mailbox: 'owner@gsslatam.com', conversationId: 'C1', idRequest: rid }]);
    m.findUser.mockResolvedValue({ email: 'owner@gsslatam.com' });
    m.getMailAccess.mockResolvedValue({ idUser: 'owner', email: 'owner@gsslatam.com' });
    m.readThreadReplies.mockImplementation(async (_d, _a, _l, onReply) => {
      await onReply({ internetMessageId: '<r@x>', from: { nombre: 'Rep', correo: 'rep@x.co' }, subject: 'RE: S', receivedAt: '', text: 'Gracias' });
      return { added: 1 };
    });
    const res = await post(String(rid));
    expect(await res.json()).toEqual({ added: 1, errors: 0, unavailable: false });
    expect(m.getMailAccess).toHaveBeenCalledWith(expect.anything(), 'owner@gsslatam.com');
    expect(m.recordEvent.mock.calls[0][1]).toMatchObject({ requestId: rid, type: 'email_in', emailTo: 'rep@x.co', visibility: 'reporter' });
    // The automatic check right after is throttled; the button (force) is not.
    expect(await (await post(String(rid), {})).json()).toMatchObject({ skipped: true });
  });

  it('reads the threads of the shared mailbox of the case program, never one of another company', async () => {
    m.pharmacovigilanceRequestCompany.mockResolvedValue(1);
    m.mailMode.mockReturnValue('graph');
    const rid = ++requestNo;
    m.threadLinksOfRequest.mockResolvedValue([
      { idLink: 1, idUser: 'u1', mailbox: 'farmacovigilancia@olp.com', conversationId: 'C1', idRequest: rid },
      { idLink: 2, idUser: 'u1', mailbox: 'otra@ryan.com', conversationId: 'C2', idRequest: rid },
    ]);
    m.findProgramMailbox.mockImplementation(async (_p, mailbox: string) =>
      mailbox === 'farmacovigilancia@olp.com'
        ? { companyId: 1, company: 'ONELATAMPHARMA', program: 'pharmacovigilance', mailbox }
        : { companyId: 4, company: 'RYAN', program: 'pharmacovigilance', mailbox }
    );
    m.findUser.mockResolvedValue({ name: 'Ana' });
    m.readThreadReplies.mockResolvedValue({ added: 0 });
    await post(String(rid));
    expect(m.readThreadReplies).toHaveBeenCalledTimes(1);
    expect(m.readThreadReplies.mock.calls[0][1]).toMatchObject({ email: 'farmacovigilancia@olp.com', idUser: 'u1' });
    expect(m.getMailAccess).not.toHaveBeenCalled();
  });
});

describe('GET /api/pharmacovigilance/requests/[id]/dossier', () => {
  const get = () => dossierGET(new Request('http://x/d'), params('7'));

  it('needs the manage permission for the company', async () => {
    m.pharmacovigilanceRequestCompany.mockResolvedValue(1);
    m.getPharmacovigilanceManageCompanyIds.mockResolvedValue([]);
    expect((await get()).status).toBe(403);
    expect(m.htmlToPdf).not.toHaveBeenCalled();
  });

  it('returns the PDF and logs the download', async () => {
    m.pharmacovigilanceRequestCompany.mockResolvedValue(1);
    m.getPharmacovigilanceManageCompanyIds.mockResolvedValue([1]);
    mockDetailQueries([
      {
        recordset: [
          { id_company: 1, id_user: 'dq', name: 'Daniel Quiroga', email: 'daniel.quiroga@gsslatam.com' },
        ],
      },
    ]);
    m.htmlToPdf.mockResolvedValue(new Uint8Array([37, 80, 68, 70]));
    const res = await get();
    expect(res.status).toBe(200);
    expect(res.headers.get('Content-Type')).toBe('application/pdf');
    expect(res.headers.get('Content-Disposition')).toContain('Expediente-FV-1-26.pdf');
    const html = String(m.htmlToPdf.mock.calls[0][0]);
    expect(html).toContain('Expediente FV-1-26');
    expect(html).toContain('Daniel Quiroga');
    expect(html).toContain('Documento confidencial');
    expect(m.recordEvent.mock.calls[0][1]).toMatchObject({ type: 'dossier', visibility: 'internal' });
  });
});

describe('POST /api/pharmacovigilance/templates', () => {
  const post = (body: unknown) => templatesPOST(json('http://x/t', body));
  const base = { name: 'Acuse', subject: 'Asunto', body: 'Texto' };

  beforeEach(() => {
    // Manages pharmacovigilance in company 1 only (no technovigilance).
    m.getPharmacovigilanceManageCompanyIds.mockImplementation(async (_email: string, program: string) =>
      program === 'pharmacovigilance' ? [1] : []
    );
  });

  it('lets a manager of one program save shared templates (existing ones are shared)', async () => {
    m.query.mockResolvedValueOnce({ recordset: [{ id: 3, id_company: null, name: 'x', subject: 's', body: 'b', status_key: null, active: true, display_order: 0, module_key: null }] });
    m.query.mockResolvedValueOnce({ recordset: [{ id: 3 }] });
    const res = await post({ ...base, id: 3, program: null });
    expect(res.status).toBe(200);
  });

  it('does not let a pharmacovigilance-only manager edit a technovigilance template', async () => {
    m.query.mockResolvedValueOnce({ recordset: [{ id: 9, id_company: null, name: 'x', subject: 's', body: 'b', status_key: null, active: true, display_order: 0, module_key: 'technovigilance' }] });
    const res = await post({ ...base, id: 9, program: 'pharmacovigilance', active: false });
    expect(res.status).toBe(403);
    expect(m.query).toHaveBeenCalledTimes(1);
  });

  it('saves a shared template on a database without the program column', async () => {
    m.query.mockRejectedValueOnce(Object.assign(new Error('Invalid column name'), { number: 207 }));
    m.query.mockResolvedValueOnce({ recordset: [{ id: 11 }] });
    const res = await post({ ...base, program: null });
    expect(res.status).toBe(200);
    expect(String(m.query.mock.calls[1][0])).not.toContain('module_key');
  });

  it('explains what is missing when a one-program template cannot be stored', async () => {
    m.query.mockRejectedValueOnce(Object.assign(new Error('Invalid column name'), { number: 207 }));
    const res = await post({ ...base, program: 'pharmacovigilance' });
    expect(res.status).toBe(503);
    expect((await res.json()).error).toMatch(/SQL de tecnovigilancia/);
  });
});
