import 'server-only';
import { checkAdminPrivileges } from '../access-control';

/**
 * ATTENDANCE PILOT - who can open the pilot: SynerLink admins and the accounts in ATT_PILOT_EMAILS (comma separated).
 * By default it includes the testing QA user for verification screenshots.
 */
const DEFAULT_PILOT_EMAILS = ['qa.sgc@gsslatam.com'];

export function pilotEmails(): string[] {
  const raw = process.env.ATT_PILOT_EMAILS;
  const list = raw ? raw.split(',') : DEFAULT_PILOT_EMAILS;
  return list.map((e) => e.trim().toLowerCase()).filter(Boolean);
}

export async function canUseAttendancePilot(email: string | null | undefined): Promise<boolean> {
  if (!email) return false;
  if (pilotEmails().includes(email.trim().toLowerCase())) return true;
  return checkAdminPrivileges(email);
}
