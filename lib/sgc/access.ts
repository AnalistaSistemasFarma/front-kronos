import type { PrismaClient } from '../../app/generated/prisma';
import { SGC_SUBPROCESS_URLS } from './constants';
import { getSharedAccountCompanyIds } from './db/sharedAccounts';
import { resolveSgcAccess, type SgcCompanyAccess } from './permissions';
import { restrictSharedAccess } from './sharedAccounts';

/**
 * Acceso del usuario al SGC documental, leído de la base.
 *
 * Recibe el cliente Prisma como parámetro (en vez de importar el singleton)
 * para que la ruta use el de la app y las pruebas de integración usen uno
 * apuntando al SQL Server efímero de CI.
 */
export type SgcAccessDb = Pick<PrismaClient, 'subprocessUserCompany' | 'sgcCompanyConfig' | '$queryRaw'>;

/** Ids de las empresas con el SGC activado (`sgc.company_config.is_active`). */
export async function getActiveSgcCompanyIds(db: Pick<PrismaClient, 'sgcCompanyConfig'>): Promise<number[]> {
  const rows = await db.sgcCompanyConfig.findMany({
    where: { is_active: true },
    select: { id_company: true },
  });
  return rows.map((r) => r.id_company);
}

/**
 * Effective access per company of the user with that email.
 * COD-09 / URS-ACC-01: in the companies where the email is a SHARED account
 * (sgc.shared_account) it only reads (sharedAccount: true, no write flags).
 */
export async function getSgcAccessForUser(db: SgcAccessDb, userEmail: string): Promise<SgcCompanyAccess[]> {
  const [grants, activeIds, shared] = await Promise.all([
    db.subprocessUserCompany.findMany({
      where: {
        // Sprint 6: una persona desactivada pierde el SGC de inmediato, aunque su sesión (JWT) siga vigente.
        companyUser: { user: { email: userEmail, isActive: true } },
        subprocess: { subprocess_url: { in: Object.values(SGC_SUBPROCESS_URLS) } },
      },
      select: {
        subprocess: { select: { subprocess_url: true } },
        companyUser: { select: { company: { select: { id_company: true, company: true } } } },
      },
    }),
    getActiveSgcCompanyIds(db),
    getSharedAccountCompanyIds(db, userEmail),
  ]);

  const access = resolveSgcAccess(
    grants.map((g) => ({
      subprocessUrl: g.subprocess.subprocess_url,
      idCompany: g.companyUser.company.id_company,
      companyName: g.companyUser.company.company,
    })),
    activeIds
  );
  return shared.size ? restrictSharedAccess(access, shared) : access;
}
