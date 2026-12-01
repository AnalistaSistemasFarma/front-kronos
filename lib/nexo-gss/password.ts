/**
 * NEXO GSS — report user password (2026-11-30), SERVER only.
 * It is generated with `node:crypto`, shown ONCE, and only its bcrypt hash is stored (cost 12,
 * prefix $2b$ with bcryptjs 3). It is never stored or logged in plain text.
 */
import 'server-only';
import { randomBytes } from 'node:crypto';
import { hash } from 'bcryptjs';
import { REPORT_HASH_COST, isReportPasswordHash, passwordFromRandomBytes, REPORT_PASSWORD_LENGTH } from './rules';

export function generateReportPassword(): string {
  return passwordFromRandomBytes(randomBytes(REPORT_PASSWORD_LENGTH));
}

/** New password and its hash. Throws if the hash does not have the shape Nexo GSS requires. */
export async function newReportPassword(): Promise<{ password: string; hash: string }> {
  const password = generateReportPassword();
  const passwordHash = await hash(password, REPORT_HASH_COST);
  if (!isReportPasswordHash(passwordHash)) throw new Error('Hash de contraseña inesperado');
  return { password, hash: passwordHash };
}
