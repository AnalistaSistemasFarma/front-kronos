/**
 * ACCOUNT LOCKOUT — side effects when an account gets locked: user_audit_log row, email to
 * the person and bell/push notice to the administrators (each one switchable in the settings).
 *
 * Runs AFTER the login response (setImmediate) and never throws: notifying must not delay or
 * break the login. Unknown identifiers (no account) get no email: there is nobody to tell.
 */
import 'server-only';
import { sendServerMessage } from '../../email/sendServerMessage';
import { prisma } from '../../prisma';
import type { SecuritySettings } from './settings';
import { brandText } from '../../brand/config';

export interface LockedAccountEvent {
  identifier: string;
  userId: string | null;
  userEmail: string | null;
  userName: string | null;
  lockedUntil: Date | null;
  failedAttempts: number;
  clientIp: string | null;
}

function formatColombia(date: Date): string {
  return date.toLocaleString('es-CO', { timeZone: 'America/Bogota', dateStyle: 'medium', timeStyle: 'short' });
}

function untilText(lockedUntil: Date | null): string {
  return lockedUntil ? `hasta ${formatColombia(lockedUntil)}` : 'hasta que un administrador la desbloquee';
}

async function adminEmails(): Promise<string[]> {
  const rows = await prisma.$queryRaw<Array<{ email: string }>>`
    SELECT email FROM [user]
    WHERE isActive = 1 AND LOWER(LTRIM(RTRIM(role))) IN ('admin', 'super_user')
  `;
  return rows.map((r) => r.email).filter(Boolean);
}

export async function handleAccountLocked(event: LockedAccountEvent, settings: SecuritySettings): Promise<void> {
  const tasks: Promise<unknown>[] = [];
  if (event.userId) {
    tasks.push(
      prisma.userAuditLog.create({
        data: {
          user_id: event.userId,
          action: 'ACCOUNT_LOCK',
          performed_by: 'system',
          details: `Cuenta bloqueada por ${event.failedAttempts} intentos fallidos ${untilText(event.lockedUntil)}${event.clientIp ? ` (última IP ${event.clientIp})` : ''}`.slice(0, 4000),
        },
      })
    );
  }
  if (settings.notifyUserOnLockout && event.userEmail) {
    tasks.push(
      sendServerMessage({
        userEmail: event.userEmail,
        title: brandText('Su acceso con contraseña a SynerLink fue bloqueado'),
        table: [
          { 'Detalle': 'Motivo', 'Valor': `${event.failedAttempts} intentos fallidos de inicio de sesión` },
          { 'Detalle': 'Bloqueado', 'Valor': untilText(event.lockedUntil) },
        ],
        outro:
          'Si no fue usted, cambie su contraseña al recuperar el acceso y avise al equipo de tecnología. Si tiene cuenta Microsoft de la compañía, puede seguir ingresando con ella según la política vigente.',
      })
    );
  }
  if (settings.notifyAdminsOnLockout) {
    tasks.push(
      adminEmails().then(async (emails) => {
        // Lazy: notifications.js pulls dbconfig.js; loading it only when a lock happens keeps the
        // NextAuth route light for every module (and test) that imports authOptions.
        const { createAndSendNotifications } = await import('../../notifications.js');
        return createAndSendNotifications(emails, {
          title: 'Cuenta bloqueada por intentos fallidos',
          body: `${event.userName || event.userEmail || event.identifier}: ${event.failedAttempts} intentos fallidos; bloqueada ${untilText(event.lockedUntil)}.`,
          url: '/process/administration/users',
          tag: 'account-lockout',
        });
      })
    );
  }
  const results = await Promise.allSettled(tasks);
  for (const r of results) {
    if (r.status === 'rejected') {
      console.error('[account-security] Lockout notice failed:', r.reason instanceof Error ? r.reason.message : r.reason);
    }
  }
}

/** Fire and forget, after the response. */
export function scheduleAccountLockedNotice(event: LockedAccountEvent, settings: SecuritySettings): void {
  setImmediate(() => {
    handleAccountLocked(event, settings).catch((error) => {
      console.error('[account-security] Lockout notice failed:', error instanceof Error ? error.message : error);
    });
  });
}
