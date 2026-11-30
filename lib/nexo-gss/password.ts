/**
 * NEXO GSS — contraseña de un usuario de reportes (2026-11-30), SOLO servidor.
 * Se genera con `node:crypto`, se muestra UNA vez y solo se guarda su hash bcrypt (costo 12,
 * prefijo $2b$ con bcryptjs 3). Nunca se guarda ni se registra en texto.
 */
import 'server-only';
import { randomBytes } from 'node:crypto';
import { hash } from 'bcryptjs';
import { REPORT_HASH_COST, isReportPasswordHash, passwordFromRandomBytes, REPORT_PASSWORD_LENGTH } from './rules';

export function generateReportPassword(): string {
  return passwordFromRandomBytes(randomBytes(REPORT_PASSWORD_LENGTH));
}

/** Contraseña nueva y su hash. Lanza si el hash no tiene la forma que exige Nexo GSS. */
export async function newReportPassword(): Promise<{ password: string; hash: string }> {
  const password = generateReportPassword();
  const passwordHash = await hash(password, REPORT_HASH_COST);
  if (!isReportPasswordHash(passwordHash)) throw new Error('Hash de contraseña inesperado');
  return { password, hash: passwordHash };
}
