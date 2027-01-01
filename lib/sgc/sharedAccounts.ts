import { SgcError } from './errors';
import type { SgcCompanyAccess } from './permissions';

/**
 * SHARED ACCOUNTS (COD-09, URS-ACC-01) — pure rules.
 *
 * A shared (generic, non-personal) email registered by Quality for a company
 * in sgc.shared_account can only CONSULT the SGC: any write (drafts, requests,
 * signatures, approvals, publication, annulment, configuration, uncontrolled
 * copies, etc.) is rejected with 403 on the server.
 */

export const SGC_SHARED_ACCOUNT_DENIAL = 'Las cuentas compartidas solo pueden consultar el SGC.';

const READ_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/**
 * POST routes that only record what the person is CONSULTING (they never
 * change SGC content): viewer audit events, reading progress reported by the
 * viewer and the personal read-only iCal link.
 */
const READ_ONLY_POST_PATHS: readonly RegExp[] = [/^\/api\/sgc\/viewer-events\/?$/, /^\/api\/sgc\/reading\/\d+\/progress\/?$/, /^\/api\/sgc\/ical\/?$/];

/** true when the request is a write in the SGC (anything but a read or a read-only route). */
export function isSgcWriteRequest(method: string, pathname: string): boolean {
  if (READ_METHODS.has(method.toUpperCase())) return false;
  return !READ_ONLY_POST_PATHS.some((r) => r.test(pathname));
}

/** Companies where the person is a shared account lose every write permission (they keep reading). */
export function restrictSharedAccess(access: readonly SgcCompanyAccess[], sharedCompanyIds: ReadonlySet<number>): SgcCompanyAccess[] {
  return access.map((a) => (sharedCompanyIds.has(a.idCompany) ? { ...a, canRead: true, canManage: false, canQuality: false, canAdminFlows: false, sharedAccount: true } : a));
}

/**
 * Reason to reject a write by a shared account (or null). The person is
 * read-only if the email is marked shared in ANY company where it has SGC
 * access: a generic mailbox is the same mailbox in every company.
 */
export function sharedAccountWriteDenial(method: string, pathname: string, access: readonly SgcCompanyAccess[]): string | null {
  if (!access.some((a) => a.sharedAccount) || !isSgcWriteRequest(method, pathname)) return null;
  return SGC_SHARED_ACCOUNT_DENIAL;
}

export interface SgcSharedAccountInput {
  email: string;
  reason: string;
}

export function normalizeSharedAccountInput(raw: { email?: unknown; reason?: unknown } | null | undefined): SgcSharedAccountInput {
  const email = typeof raw?.email === 'string' ? raw.email.trim().toLowerCase() : '';
  const reason = typeof raw?.reason === 'string' ? raw.reason.trim() : '';
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 255) throw new SgcError('Indique un correo válido de la cuenta compartida.');
  if (reason.length < 5) throw new SgcError('Escriba el motivo (mínimo 5 caracteres).');
  return { email, reason: reason.slice(0, 1000) };
}
