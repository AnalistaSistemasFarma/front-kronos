import { beforeEach, describe, expect, it, vi } from 'vitest';

// Pharmacovigilance module routes: session, module subprocess per company and SQL filters.
// Session, permission and SQL are mocked.

const m = vi.hoisted(() => ({
  getServerSession: vi.fn(),
  getPharmacovigilanceCompanyIds: vi.fn(),
  pharmacovigilanceRequestCompany: vi.fn(),
  query: vi.fn(),
  input: vi.fn(),
  withMssqlPool: vi.fn(),
}));

vi.mock('next-auth', () => ({ getServerSession: m.getServerSession }));
vi.mock('../../auth/[...nextauth]/route', () => ({ authOptions: {} }));
vi.mock('../../../../lib/prisma', () => ({ prisma: {} }));
vi.mock('../../../../lib/mssqlPool', () => ({
  sql: { Int: 'INT', Date: 'DATE', NVarChar: () => 'NVARCHAR', MAX: -1 },
  withMssqlPool: m.withMssqlPool,
}));
vi.mock('../../../../lib/pharmacovigilance/access', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../../lib/pharmacovigilance/access')>();
  return {
    ...actual,
    getPharmacovigilanceCompanyIds: m.getPharmacovigilanceCompanyIds,
    pharmacovigilanceRequestCompany: m.pharmacovigilanceRequestCompany,
  };
});

import { GET as listGET } from '../requests/route';
import { GET as detailGET } from '../requests/[id]/route';

const pool = { request: () => ({ input: m.input, query: m.query }) };

beforeEach(() => {
  for (const fn of Object.values(m)) fn.mockReset();
  m.getServerSession.mockResolvedValue({ user: { email: 'ana@gsslatam.com' } });
  m.getPharmacovigilanceCompanyIds.mockResolvedValue([1, 4]);
  m.input.mockImplementation(() => ({ input: m.input, query: m.query }));
  m.withMssqlPool.mockImplementation((fn: (p: typeof pool) => unknown) => fn(pool));
});

const listReq = (qs = '') => new Request(`http://x/api/pharmacovigilance/requests${qs}`);
const detail = (id: string) => detailGET(new Request(`http://x/api/pharmacovigilance/requests/${id}`), { params: Promise.resolve({ id }) });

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

  it('limits the query to the granted companies and to the module categories', async () => {
    m.query
      .mockResolvedValueOnce({ recordset: [{ id_company: 1, company: 'FARMALOGICA S.A.' }] })
      .mockResolvedValueOnce({
        recordset: [
          { id: 7, consecutive: null, id_company: 1, company: 'FARMALOGICA S.A.', process: 'Reporte', created_at: new Date(), date_resolution: null, status_req: 1, status: 'Abierto', owners: 'Ana' },
          { id: 8, consecutive: null, id_company: 1, company: 'FARMALOGICA S.A.', process: 'Reporte', created_at: new Date(), date_resolution: null, status_req: 1, status: 'Abierto', owners: 'Ana' },
        ],
      })
      .mockResolvedValueOnce({
        recordset: [
          { id_request_general: 7, field_label: '¿Es un evento serio?', display_order: 12, value: 'Causa la muerte' },
          { id_request_general: 8, field_label: '¿Es un evento serio?', display_order: 12, value: 'No' },
        ],
      });

    const res = await listGET(listReq());
    expect(res.status).toBe(200);
    const body = await res.json();
    const baseSql = String(m.query.mock.calls[1][0]);
    expect(baseSql).toContain('AND rg.id_company IN (@pvCompany0, @pvCompany1)');
    expect(baseSql).toContain("pvx.module_key = 'pharmacovigilance'");
    expect(m.input).toHaveBeenCalledWith('pvCompany0', 'INT', 1);
    expect(m.input).toHaveBeenCalledWith('pvCompany1', 'INT', 4);
    // Serious events first, then newest.
    expect(body.rows.map((r: { id: number }) => r.id)).toEqual([7, 8]);
    expect(body.counts).toMatchObject({ open: 2, seriousOpen: 1 });
    expect(body.companies).toEqual([{ id: 1, name: 'FARMALOGICA S.A.' }]);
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

  it('404 when the request is not part of the module', async () => {
    m.pharmacovigilanceRequestCompany.mockResolvedValue(null);
    expect((await detail('7')).status).toBe(404);
    expect(m.query).not.toHaveBeenCalled();
  });

  it('403 when the request belongs to a company outside the grant', async () => {
    m.pharmacovigilanceRequestCompany.mockResolvedValue(9);
    expect((await detail('7')).status).toBe(403);
    expect(m.query).not.toHaveBeenCalled();
  });

  it('200 with the answers grouped by section', async () => {
    m.pharmacovigilanceRequestCompany.mockResolvedValue(1);
    m.query
      .mockResolvedValueOnce({
        recordset: [{ id: 7, consecutive: null, company: 'FARMALOGICA S.A. ', process: 'Reporte', subject_request: 'S', created_at: new Date(), status_req: 1, status: 'Abierto', resolution: null, date_resolution: null }],
      })
      .mockResolvedValueOnce({ recordset: [{ field_label: 'Iniciales del paciente', display_order: 2, value: 'J.P.' }] })
      .mockResolvedValueOnce({ recordset: [] });
    const res = await detail('7');
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.request.company).toBe('FARMALOGICA S.A.');
    expect(body.sections).toEqual([{ key: 'patient', title: 'Datos del paciente', fields: [{ label: 'Iniciales del paciente', value: 'J.P.' }] }]);
  });
});
