import bcrypt from 'bcryptjs';
import type { PrismaClient } from '../../../app/generated/prisma';
import { SGC_AUDIT_ACTIONS } from '../audit';
import { SgcError } from '../errors';
import { SGC_SIGNATURE_PASSWORD_AUTH_METHOD } from './signaturePassword';

/**
 * REAUTENTICACIÓN en el momento de firmar (decisión de Nicolás, 2026-09-30
 * 17:24: «firma propia, con reautenticación y motivo»).
 *
 * La persona vuelve a escribir su contraseña de SynerLink; se compara con el
 * hash bcrypt de dbo.[user] (la misma regla del inicio de sesión: usuario
 * activo, no proveedor). La contraseña NUNCA se guarda, ni se registra, ni
 * viaja a la evidencia o a la auditoría: solo queda «reautenticación correcta»
 * o «fallida».
 *
 * Bloqueo: 5 intentos fallidos en 15 minutos bloquean la firma de esa persona
 * por el resto de la ventana (cuenta en sgc.audit_log, inmodificable).
 */

/**
 * true = SynerLink password correct; 'contrasena_firma' = personal signature password correct (COD-15:
 * people without a SynerLink password, who log in with Microsoft); false = wrong.
 */
export type SgcPasswordVerifier = (email: string, password: string) => Promise<boolean | typeof SGC_SIGNATURE_PASSWORD_AUTH_METHOD>;

export const SGC_REAUTH_MAX_FAILURES = 5;
export const SGC_REAUTH_WINDOW_MINUTES = 15;

const SUPPLIER_ROLE = 'supplier';

let dummyHash: string | null = null;
function dummy(): string {
  dummyHash ??= bcrypt.hashSync('sgc-sin-usuario', 10);
  return dummyHash;
}

/**
 * COD-15: latest rows of the personal signature password (newest first; the first is the current one,
 * a NULL hash = reset). Empty when sgc.signature_password does not exist yet.
 */
export async function signaturePasswordRows(db: Pick<PrismaClient, '$queryRaw'>, email: string, take: number): Promise<{ password_hash: string | null; created_at: Date }[]> {
  const exists = await db.$queryRaw<{ ok: number }[]>`SELECT CASE WHEN OBJECT_ID(N'sgc.signature_password', N'U') IS NULL THEN 0 ELSE 1 END AS ok`;
  if (exists[0]?.ok !== 1) return [];
  return db.$queryRaw<{ password_hash: string | null; created_at: Date }[]>`
    SELECT TOP (${take}) password_hash, created_at FROM [sgc].[signature_password]
    WHERE user_email = ${email.trim().toLowerCase()} ORDER BY id_signature_password DESC`;
}

/** Current signature password hash of the person (null = none or reset). */
export async function currentSignaturePasswordHash(db: Pick<PrismaClient, '$queryRaw'>, email: string): Promise<string | null> {
  const [row] = await signaturePasswordRows(db, email, 1);
  return row?.password_hash?.trim() || null;
}

/**
 * Verificador real: compara con el hash bcrypt del usuario de SynerLink. COD-15: si la persona NO
 * tiene contraseña de SynerLink (ingresa con Microsoft), compara con su contraseña de firma personal.
 */
export function synerlinkPasswordVerifier(db: Pick<PrismaClient, '$queryRaw'>): SgcPasswordVerifier {
  return async (email, password) => {
    const rows = await db.$queryRaw<{ password: string | null; role: string; isActive: boolean }[]>`
      SELECT TOP 1 password, role, isActive FROM [dbo].[user]
      WHERE LOWER(LTRIM(RTRIM(email))) = LOWER(LTRIM(RTRIM(${email})))`;
    const user = rows[0];
    if (user && !user.password && user.isActive && user.role !== SUPPLIER_ROLE) {
      const hash = await currentSignaturePasswordHash(db, email);
      if (hash) return (await bcrypt.compare(password, hash)) ? SGC_SIGNATURE_PASSWORD_AUTH_METHOD : false;
    }
    if (!user || !user.password || !user.isActive || user.role === SUPPLIER_ROLE) {
      // Mismo costo que una comparación real: no revela si el usuario existe.
      await bcrypt.compare(password, dummy());
      return false;
    }
    return bcrypt.compare(password, user.password);
  };
}

/** COD-15: an active person without a SynerLink password who has not defined a signature password yet. */
export function signaturePasswordMissing(db: Pick<PrismaClient, '$queryRaw'>): (email: string) => Promise<boolean> {
  return async (email) => {
    const rows = await db.$queryRaw<{ password: string | null; role: string; isActive: boolean }[]>`
      SELECT TOP 1 password, role, isActive FROM [dbo].[user]
      WHERE LOWER(LTRIM(RTRIM(email))) = LOWER(LTRIM(RTRIM(${email})))`;
    const user = rows[0];
    if (!user || user.password || !user.isActive || user.role === SUPPLIER_ROLE) return false;
    return !(await currentSignaturePasswordHash(db, email));
  };
}

/** Intentos fallidos recientes de la persona (desde la auditoría). */
export async function recentReauthFailures(db: Pick<PrismaClient, 'sgcAuditLog'>, email: string, now: Date): Promise<number> {
  const since = new Date(now.getTime() - SGC_REAUTH_WINDOW_MINUTES * 60_000);
  return db.sgcAuditLog.count({
    where: { actor_email: email.trim().toLowerCase(), action: SGC_AUDIT_ACTIONS.firmaReautenticacionFallida, occurred_at: { gte: since } },
  });
}

/** Lanza 429 si la persona agotó los intentos de la ventana. */
export async function assertReauthNotLocked(db: Pick<PrismaClient, 'sgcAuditLog'>, email: string, now: Date): Promise<void> {
  const failures = await recentReauthFailures(db, email, now);
  if (failures >= SGC_REAUTH_MAX_FAILURES) {
    throw new SgcError(`Firma bloqueada: ${SGC_REAUTH_MAX_FAILURES} intentos con contraseña incorrecta en ${SGC_REAUTH_WINDOW_MINUTES} minutos. Espere e intente de nuevo.`, 429);
  }
}
