import { beforeEach, describe, expect, it, vi } from 'vitest';

// Health records hotfix (2026-12-16): the list follows every SL page and reads
// companies one after another; an update saves the change and its log rows in
// one PATCH. Session, permissions and the Service Layer are mocked.

const m = vi.hoisted(() => ({
  getServerSession: vi.fn(),
  getHealthRecordsAccess: vi.fn(),
  getCompanyEndpointForUser: vi.fn(),
  sapLogin: vi.fn(),
  sapLogout: vi.fn(),
  sapGet: vi.fn(),
  sapGetAll: vi.fn(),
  sapPatch: vi.fn(),
  notifyChanges: vi.fn(),
  notifyObsolete: vi.fn(),
}));

vi.mock('next-auth', () => ({ getServerSession: m.getServerSession }));
vi.mock('../../auth/[...nextauth]/route', () => ({ authOptions: {} }));
vi.mock('../../../../lib/prisma', () => ({ prisma: {} }));
vi.mock('../../../../lib/health-records/access', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../../lib/health-records/access')>();
  return {
    ...actual,
    getHealthRecordsAccess: m.getHealthRecordsAccess,
    getCompanyEndpointForUser: m.getCompanyEndpointForUser,
  };
});
vi.mock('../../../../lib/health-records/notifications', () => ({
  notifyChanges: m.notifyChanges,
  notifyObsolete: m.notifyObsolete,
  toNotifyWarning: () => undefined,
}));
vi.mock('../../../../lib/sap/serviceLayer', () => {
  class SapError extends Error {
    status = 500;
    detail = '';
  }
  return {
    SapError,
    sapLogin: m.sapLogin,
    sapLogout: m.sapLogout,
    sapGet: m.sapGet,
    sapGetAll: m.sapGetAll,
    sapPatch: m.sapPatch,
    sapPost: vi.fn(),
    sapDelete: vi.fn(),
  };
});

import { SAP_HEALTH_RECORD_FIELDS as F, SAP_HEALTH_RECORD_LOG_FIELDS as LOG } from '../../../../lib/health-records/sap-contract';
import { POST as listPOST } from '../list/route';
import { POST as updatePOST } from '../update/route';

const endpoint = (db: string, log: string) => ({
  baseUrl: 'https://sl',
  username: 'u',
  password: 'p',
  companyDB: db,
  healthRecordsEntity: 'FAR_RegiSanitario',
  healthRecordsLogCollection: log,
});

const req = (body: unknown) =>
  new Request('http://x/api/health-records', { method: 'POST', body: JSON.stringify(body) });

beforeEach(() => {
  for (const fn of Object.values(m)) fn.mockReset();
  m.getServerSession.mockResolvedValue({ user: { email: 'ana@gsslatam.com', name: 'Ana' } });
  m.sapLogin.mockImplementation(async (c: { companyDB: string }) => ({ db: c.companyDB }));
  m.notifyChanges.mockResolvedValue({});
});

describe('POST /api/health-records/list', () => {
  it('reads every page per company, sequentially, ordered by DocNum', async () => {
    m.getHealthRecordsAccess.mockResolvedValue([
      { idCompany: 1, companyName: 'FARMA', canRead: true, canWrite: false, endpoint: endpoint('F', 'FAR_LOG_REG_SANICollection') },
      { idCompany: 2, companyName: 'RYAN', canRead: true, canWrite: false, endpoint: endpoint('R', 'RYAN_LOGS_REGSANCollection') },
    ]);
    let active = 0;
    let maxActive = 0;
    m.sapGetAll.mockImplementation(async (s: { db: string }) => {
      active += 1;
      maxActive = Math.max(maxActive, active);
      await new Promise((r) => setTimeout(r, 5));
      active -= 1;
      const n = s.db === 'F' ? 363 : 107;
      return Array.from({ length: n }, (_, i) => ({ DocNum: n - i, U_Referencia: `${s.db}${i}` }));
    });

    const res = await listPOST(req({}) as never);
    const data = await res.json();

    expect(res.status).toBe(200);
    expect(data.items).toHaveLength(363 + 107);
    expect(maxActive).toBe(1);
    const [, path, opts] = m.sapGetAll.mock.calls[0];
    expect(path).toContain('%24orderby=DocNum+desc');
    expect(path).not.toContain('%24top');
    expect(opts.cap).toBe(20000);
  });

  it('keeps the other companies when one fails', async () => {
    m.getHealthRecordsAccess.mockResolvedValue([
      { idCompany: 1, companyName: 'FARMA', canRead: true, canWrite: false, endpoint: endpoint('F', 'L') },
      { idCompany: 2, companyName: 'RYAN', canRead: true, canWrite: false, endpoint: endpoint('R', 'L') },
    ]);
    m.sapGetAll.mockImplementation(async (s: { db: string }) => {
      if (s.db === 'F') throw new Error('down');
      return [{ DocNum: 1 }];
    });
    const data = await (await listPOST(req({}) as never)).json();
    expect(data.items).toHaveLength(1);
    expect(data.errors).toEqual([{ companyId: 1, companyName: 'FARMA', message: 'down' }]);
  });
});

describe('POST /api/health-records/update', () => {
  it('saves the change and its old -> new log rows in a single PATCH', async () => {
    m.getCompanyEndpointForUser.mockResolvedValue({
      idCompany: 1,
      companyName: 'FARMA',
      canRead: true,
      canWrite: true,
      endpoint: endpoint('F', 'FAR_LOG_REG_SANICollection'),
    });
    m.sapGet.mockImplementation(async (_s: unknown, path: string) => {
      if (path.startsWith('UserObjectsMD')) return {};
      return { DocNum: 320, [F.marketingStatus]: 'Activo' };
    });

    const res = await updatePOST(
      req({
        companyId: 1,
        docNum: 320,
        changes: { [F.marketingStatus]: 'Inactivo' },
        comentario: 'QA', // english-check-ignore: existing /update API body field (external contract)
      }) as never
    );

    expect(res.status).toBe(200);
    expect(m.sapPatch).toHaveBeenCalledTimes(1);
    const [, path, body] = m.sapPatch.mock.calls[0];
    expect(path).toBe('FAR_RegiSanitario(320)');
    expect(body[F.marketingStatus]).toBe('Inactivo');
    expect(body.FAR_LOG_REG_SANICollection).toEqual([
      expect.objectContaining({
        [LOG.userName]: 'Ana',
        [LOG.comment]:
          'Se ha modificado el campo "Estado Comercialización". Nuevo valor: "Inactivo". Valor anterior: "Activo".',
      }),
      expect.objectContaining({ [LOG.userName]: 'Ana', [LOG.comment]: 'QA' }),
    ]);
  });
});
