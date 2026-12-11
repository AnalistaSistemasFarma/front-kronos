/**
 * Gate of the Security settings (server). Both conditions are required:
 *   1. Users administrator (checkAdminPrivileges: admin / super_user role or the
 *      /process/administration/users subprocess).
 *   2. admin / super_user role, OR the marker subprocess /process/administration/users/security
 *      in any company.
 * Same model as the login audit tab: managing users does not, by itself, allow changing the
 * security policy of every account.
 */
import 'server-only';
import { checkAdminPrivileges, resolveCanonicalUserEmail } from '../../access-control';
import { prisma } from '../../prisma';

export const SECURITY_SETTINGS_MARKER_URL = '/process/administration/users/security';

export async function canManageSecuritySettings(userEmail: string | null | undefined): Promise<boolean> {
  if (!userEmail) return false;
  try {
    if (!(await checkAdminPrivileges(userEmail))) return false;
    const email = await resolveCanonicalUserEmail(userEmail);
    if (!email) return false;
    const rows = await prisma.$queryRaw<Array<{ role: string | null; marker: number | null }>>`
      SELECT TOP 1 u.role,
        (SELECT TOP 1 suc.id_subprocess_user_company
           FROM [subprocess_user_company] suc
           INNER JOIN [company_user] cu ON cu.id_company_user = suc.id_company_user
           INNER JOIN [subprocess] s ON s.id_subprocess = suc.id_subprocess
          WHERE cu.id_user = u.id
            AND LOWER(LTRIM(RTRIM(ISNULL(s.subprocess_url, '')))) = ${SECURITY_SETTINGS_MARKER_URL}) AS marker
      FROM [user] u
      WHERE LOWER(LTRIM(RTRIM(u.email))) = LOWER(LTRIM(RTRIM(${email})))
    `;
    const row = rows[0];
    if (!row) return false;
    const role = row.role?.trim().toLowerCase();
    return role === 'admin' || role === 'super_user' || Boolean(row.marker);
  } catch (error) {
    console.error('[account-security] Could not check the settings access:', error);
    return false;
  }
}
