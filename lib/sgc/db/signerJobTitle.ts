import { Prisma } from '../../../app/generated/prisma';
import type { SgcDb } from './catalogs';
import { cargoOf } from './layout';
import { normalizeJobTitle, resolveSignatureJobTitles } from '../signature/jobTitle';

/**
 * Storage of the signer job title frozen at signing time (COD-12). Table
 * sgc.signature_signer_job_title (insert only, created by
 * prisma/manual/2026-12-15-sgc-signer-job-title-*.sql): one row per signature.
 * Raw SQL on purpose (no Prisma model). If the table is not there yet, signing
 * keeps working and the job title falls back to the current cargo.
 */

type Db = SgcDb | Prisma.TransactionClient;

async function tableExists(db: Pick<Db, '$queryRaw'>): Promise<boolean> {
  const rows = await db.$queryRaw<{ ok: number }[]>`SELECT CASE WHEN OBJECT_ID(N'sgc.signature_signer_job_title', N'U') IS NULL THEN 0 ELSE 1 END AS ok`;
  return rows[0]?.ok === 1;
}

/** Current job title (active SGC cargo) of a signer, or null when unknown. */
export async function currentJobTitle(db: Db, idCompany: number, email: string): Promise<string | null> {
  const map = await cargoOf(db, idCompany, [email]);
  return normalizeJobTitle(map.get(email.trim().toLowerCase()));
}

/** Freezes the job title of a signature (inside the signing transaction). */
export async function recordSignerJobTitle(tx: Prisma.TransactionClient, idSignature: number, jobTitle: string | null, now: Date): Promise<void> {
  if (!(await tableExists(tx))) return;
  await tx.$executeRaw`INSERT INTO [sgc].[signature_signer_job_title] (id_signature, job_title, recorded_at) VALUES (${idSignature}, ${normalizeJobTitle(jobTitle)}, ${now})`;
}

/** Job titles frozen for these signatures (a row with NULL = unknown at signing time). */
export async function storedJobTitles(db: Db, ids: readonly number[]): Promise<Map<number, string | null>> {
  const list = [...new Set(ids)].filter((n) => Number.isInteger(n));
  if (!list.length || !(await tableExists(db))) return new Map();
  const rows = await db.$queryRaw<{ id_signature: number; job_title: string | null }[]>`
    SELECT id_signature, job_title FROM [sgc].[signature_signer_job_title] WHERE id_signature IN (${Prisma.join(list)})`;
  return new Map(rows.map((r) => [r.id_signature, r.job_title]));
}

/** Job title to show for each signature (frozen one, legacy fallback to the current cargo, or "Cargo no registrado"). */
export async function signatureJobTitles(db: Db, idCompany: number, signatures: readonly { id_signature: number; signer_email: string }[]): Promise<Map<number, string>> {
  if (!signatures.length) return new Map();
  const stored = await storedJobTitles(db, signatures.map((s) => s.id_signature));
  const legacy = signatures.filter((s) => !stored.has(s.id_signature)).map((s) => s.signer_email);
  const current = legacy.length ? await cargoOf(db, idCompany, legacy) : new Map<string, string>();
  return resolveSignatureJobTitles(signatures, stored, current);
}
