/**
 * Signer JOB TITLE of an SGC electronic signature (COD-12, URS-FLU-01 / 21 CFR 11.50).
 *
 * Pure helpers (safe for the browser). The job title is resolved from the active SGC cargo of the
 * signer AT SIGNING TIME and frozen in sgc.signature_signer_job_title (insert only), so a later
 * change of cargo never changes a signature already made. An unknown cargo does not block signing:
 * the signature shows "Cargo no registrado".
 */

export const SGC_JOB_TITLE_UNKNOWN = 'Cargo no registrado';

/** Max length stored (matches the column). */
export const SGC_JOB_TITLE_MAX = 200;

/** Normalizes a job title to store: trimmed, collapsed spaces, null when empty. */
export function normalizeJobTitle(value: string | null | undefined): string | null {
  const v = (value ?? '').replace(/\s+/g, ' ').trim();
  return v ? v.slice(0, SGC_JOB_TITLE_MAX) : null;
}

/** Text shown for a signer job title (never empty). */
export function jobTitleLabel(value: string | null | undefined): string {
  return normalizeJobTitle(value) ?? SGC_JOB_TITLE_UNKNOWN;
}

/**
 * Job title of each signature: the one frozen at signing time wins (even when it was unknown);
 * signatures made before the job title was recorded fall back to the current cargo of the signer.
 */
export function resolveSignatureJobTitles(
  signatures: readonly { id_signature: number; signer_email: string }[],
  stored: ReadonlyMap<number, string | null>,
  currentByEmail: ReadonlyMap<string, string>
): Map<number, string> {
  const out = new Map<number, string>();
  for (const s of signatures) {
    const frozen = stored.has(s.id_signature) ? stored.get(s.id_signature) ?? null : (currentByEmail.get(s.signer_email.trim().toLowerCase()) ?? null);
    out.set(s.id_signature, jobTitleLabel(frozen));
  }
  return out;
}
