import 'server-only';
import { checkAdminPrivileges } from '../access-control';
import { prisma } from '../prisma';

/**
 * ATTENDANCE PILOT - who can open the pilot: SynerLink admins, users with the "/process/attendance" module assigned in
 * Administration > Users (subprocess_user_company, same table as every other module) and the accounts in
 * ATT_PILOT_EMAILS (comma separated). By default it includes the testing QA user for verification screenshots.
 */
const DEFAULT_PILOT_EMAILS = ['qa.sgc@gsslatam.com'];
export const ATTENDANCE_SUBPROCESS_URL = '/process/attendance';

export function pilotEmails(): string[] {
  const raw = process.env.ATT_PILOT_EMAILS;
  const list = raw ? raw.split(',') : DEFAULT_PILOT_EMAILS;
  return list.map((e) => e.trim().toLowerCase()).filter(Boolean);
}

async function hasAttendanceModule(email: string): Promise<boolean> {
  const rows = await prisma.$queryRaw<Array<{ id: number }>>`
    SELECT TOP 1 suc.id_subprocess_user_company AS id
    FROM [subprocess_user_company] suc
    INNER JOIN [company_user] cu ON cu.id_company_user = suc.id_company_user
    INNER JOIN [user] u ON u.id = cu.id_user
    INNER JOIN [subprocess] s ON s.id_subprocess = suc.id_subprocess
    WHERE LOWER(LTRIM(RTRIM(u.email))) = LOWER(LTRIM(RTRIM(${email})))
      AND LOWER(LTRIM(RTRIM(ISNULL(s.subprocess_url, '')))) = ${ATTENDANCE_SUBPROCESS_URL}
  `;
  return rows.length > 0;
}

export async function canUseAttendancePilot(email: string | null | undefined): Promise<boolean> {
  if (!email) return false;
  if (pilotEmails().includes(email.trim().toLowerCase())) return true;
  if (await hasAttendanceModule(email)) return true;
  return checkAdminPrivileges(email);
}
