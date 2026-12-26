import { describe, expect, it, vi } from 'vitest';
import { getActiveSgcCompanyIds, getSgcAccessForUser, type SgcAccessDb } from '../access';
import { SGC_SUBPROCESS_URLS } from '../constants';

function fakeDb(grants: { url: string; id: number; name: string }[], activeIds: number[], sharedIds: number[] = []) {
  const subprocessFindMany = vi.fn().mockResolvedValue(
    grants.map((g) => ({
      subprocess: { subprocess_url: g.url },
      companyUser: { company: { id_company: g.id, company: g.name } },
    }))
  );
  const configFindMany = vi.fn().mockResolvedValue(activeIds.map((id) => ({ id_company: id })));
  const db = {
    subprocessUserCompany: { findMany: subprocessFindMany },
    sgcCompanyConfig: { findMany: configFindMany },
    $queryRaw: vi.fn().mockResolvedValue(sharedIds.map((id) => ({ id_company: id }))),
  } as unknown as SgcAccessDb;
  return { db, subprocessFindMany, configFindMany };
}

describe('SGC · lectura del acceso desde la base', () => {
  it('[SGC-REQ-004] solo toma como activas las empresas con is_active = 1', async () => {
    const { db, configFindMany } = fakeDb([], [3]);
    expect(await getActiveSgcCompanyIds(db)).toEqual([3]);
    expect(configFindMany).toHaveBeenCalledWith(expect.objectContaining({ where: { is_active: true } }));
  });

  it('[SGC-REQ-005][SGC-REQ-083] consulta solo los subprocesos del SGC del correo pedido (y solo de personas activas)', async () => {
    const { db, subprocessFindMany } = fakeDb(
      [{ url: SGC_SUBPROCESS_URLS.gestion, id: 3, name: 'ONELATAMPHARMA' }],
      [3]
    );
    const access = await getSgcAccessForUser(db, 'nicolas.rivera@gsslatam.com');
    const where = subprocessFindMany.mock.calls[0][0].where;
    // Sprint 6: solo personas ACTIVAS (una desactivada pierde el SGC aunque su sesión siga vigente).
    expect(where.companyUser).toEqual({ user: { email: 'nicolas.rivera@gsslatam.com', isActive: true } });
    expect(where.subprocess.subprocess_url.in).toEqual(Object.values(SGC_SUBPROCESS_URLS));
    expect(access).toEqual([
      { idCompany: 3, companyName: 'ONELATAMPHARMA', canRead: true, canManage: true, canQuality: false, canAdminFlows: false },
    ]);
  });

  it('[SGC-REQ-004] con permisos pero sin empresa activa devuelve lista vacía', async () => {
    const { db } = fakeDb([{ url: SGC_SUBPROCESS_URLS.lectura, id: 1, name: 'FARMALOGICA S.A.' }], [3]);
    expect(await getSgcAccessForUser(db, 'x@gsslatam.com')).toEqual([]);
  });

  it('[COD-09][URS-ACC-01] a shared account keeps reading but loses every write flag in that company only', async () => {
    const { db } = fakeDb(
      [
        { url: SGC_SUBPROCESS_URLS.calidad, id: 3, name: 'ONELATAMPHARMA' },
        { url: SGC_SUBPROCESS_URLS.gestion, id: 4, name: 'RYAN' },
      ],
      [3, 4],
      [3]
    );
    const access = await getSgcAccessForUser(db, 'calidad@olp.co');
    expect(access.find((a) => a.idCompany === 3)).toMatchObject({ canRead: true, canManage: false, canQuality: false, canAdminFlows: false, sharedAccount: true });
    expect(access.find((a) => a.idCompany === 4)).toMatchObject({ canRead: true, canManage: true });
    expect(access.find((a) => a.idCompany === 4)?.sharedAccount).toBeUndefined();
  });
});

