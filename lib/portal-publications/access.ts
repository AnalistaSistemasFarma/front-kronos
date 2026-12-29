import 'server-only';
import { prisma } from '../prisma';
import { checkAdminPrivileges } from '../access-control';
import { PUBLISH_ACCESS_URL, parseTarget, type PublicationTarget } from './constants';

/**
 * Who can publish to the portal and withdraw publications: SynerLink administrators or users
 * with the '/process/export-po-clarification/publish' subprocess (any company). Fail closed.
 */
export async function canPublishToPortal(userEmail: string): Promise<boolean> {
  if (!userEmail) return false;
  if (await checkAdminPrivileges(userEmail)) return true;
  const row = await prisma.subprocessUserCompany.findFirst({
    where: {
      companyUser: { user: { email: userEmail } },
      subprocess: { subprocess_url: PUBLISH_ACCESS_URL },
    },
    select: { id_subprocess_user_company: true },
  });
  return row !== null;
}

/** Portal third party of the national fund (NATIONAL_FUND_PORTAL_TARGET), or null if not configured. */
export function nationalFundTarget(): PublicationTarget | null {
  return parseTarget(process.env.NATIONAL_FUND_PORTAL_TARGET);
}

/** Portal public key that signs the third-party calls (PEM; one line with \n is accepted). */
export function portalPublicKey(): string | null {
  const pem = process.env.PORTAL_PUBLICATIONS_PUBLIC_KEY?.replace(/\\n/g, '\n').trim();
  return pem ? pem : null;
}
