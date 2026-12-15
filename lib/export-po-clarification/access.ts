import { prisma } from '../prisma';
import { checkAdminPrivileges } from '../access-control';
import { CLARIFICATION_ACCESS_URL } from './constants';

/**
 * Access to the export PO clarification module: SynerLink administrators or users with the
 * '/process/export-po-clarification' subprocess assigned (in any company).
 * Without permission rows the module stays hidden (fail-closed).
 */
export async function hasClarificationAccess(userEmail: string): Promise<boolean> {
  if (!userEmail) return false;
  if (await checkAdminPrivileges(userEmail)) return true;
  const row = await prisma.subprocessUserCompany.findFirst({
    where: {
      companyUser: { user: { email: userEmail } },
      subprocess: { subprocess_url: CLARIFICATION_ACCESS_URL },
    },
    select: { id_subprocess_user_company: true },
  });
  return row !== null;
}
