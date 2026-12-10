import 'server-only';
import { checkAdminPrivileges } from '../access-control';

/**
 * PILOTO ASISTENCIA — quién puede ver el piloto: administradores de SynerLink y las cuentas de ATT_PILOT_EMAILS
 * (separadas por coma). Por defecto incluye al usuario QA de pruebas para las capturas de verificación.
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
