import { prisma } from '../prisma';
import { HELP_DESK_TECHNICIAN_SUBPROCESS_ID } from '../help-desk/constants';

/**
 * Assets module (/process/help-desk/assets, API phase 2 after PR #1428).
 *
 * Access comes from the subprocess assignment in subprocess_user_company
 * (Administración → Usuarios), like the other modules. The global admin role
 * does not grant access by itself.
 *
 *   read        Activos subprocess, or help-desk technician (subprocess 1): the
 *               ticket screen lists the asset catalog to assign assets to a case.
 *   write       Activos subprocess only (create, edit, notes, delivery records).
 *   companies   Payment scheduler subprocess: its company filter reads the
 *               company list from /api/assets/consults-assets.
 *
 * Assets are not limited per company: the IT team manages the inventory of the
 * whole group and the Activos grant is usually stored on one company only.
 */
export const ASSETS_URL = '/process/help-desk/assets';
export const PAYMENTS_SCHEDULING_URL = '/process/working-capital/payments-scheduling';

/** The menu row may be stored with or without the leading slash. */
const withAndWithoutSlash = (url: string) => [url, url.slice(1)];
export const ASSETS_URL_VARIANTS = withAndWithoutSlash(ASSETS_URL);
export const PAYMENTS_SCHEDULING_URL_VARIANTS = withAndWithoutSlash(PAYMENTS_SCHEDULING_URL);

export type AssetsAccess = {
  canRead: boolean;
  canWrite: boolean;
  canListCompanies: boolean;
};

export const NO_ASSETS_ACCESS: AssetsAccess = { canRead: false, canWrite: false, canListCompanies: false };

export async function getAssetsAccess(userEmail: string): Promise<AssetsAccess> {
  const email = userEmail?.trim();
  if (!email) return NO_ASSETS_ACCESS;

  const rows = await prisma.subprocessUserCompany.findMany({
    where: {
      companyUser: { user: { email } },
      OR: [
        { id_subprocess: HELP_DESK_TECHNICIAN_SUBPROCESS_ID },
        {
          subprocess: {
            subprocess_url: { in: [...ASSETS_URL_VARIANTS, ...PAYMENTS_SCHEDULING_URL_VARIANTS] },
          },
        },
      ],
    },
    select: { id_subprocess: true, subprocess: { select: { subprocess_url: true } } },
  });

  type GrantRow = { id_subprocess: number; subprocess: { subprocess_url: string | null } | null };
  const grants: GrantRow[] = rows;
  const urls = new Set(grants.map((row) => (row.subprocess?.subprocess_url ?? '').trim()));
  const hasAssets = ASSETS_URL_VARIANTS.some((url) => urls.has(url));
  const isTechnician = grants.some((row) => row.id_subprocess === HELP_DESK_TECHNICIAN_SUBPROCESS_ID);
  const hasPaymentsScheduling = PAYMENTS_SCHEDULING_URL_VARIANTS.some((url) => urls.has(url));

  const canRead = hasAssets || isTechnician;
  return {
    canRead,
    canWrite: hasAssets,
    canListCompanies: canRead || hasPaymentsScheduling,
  };
}
