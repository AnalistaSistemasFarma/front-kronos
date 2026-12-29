/**
 * PORTAL PUBLICATIONS (2026-12-29): documents that SynerLink publishes to a third party of the
 * portal (first case: the Fondo Nacional de Estupefacientes). Folders: contract → lot → files.
 * The files stay in the SynerLink request (OneDrive); nothing is copied. The third party sees,
 * downloads and marks each document (received / approved / with observations).
 *
 * PURE module (no database).
 */

/** Subprocess that allows publishing and withdrawing (admins always can). */
export const PUBLISH_ACCESS_URL = '/process/export-po-clarification/publish';

/** Review states a third party can set from the portal (plus the initial «pending»). */
export const REVIEW_STATES = ['pending', 'received', 'approved', 'observed'] as const;
export type ReviewState = (typeof REVIEW_STATES)[number];
export const PORTAL_REVIEW_STATES: readonly ReviewState[] = ['received', 'approved', 'observed'];

export const REVIEW_LABEL: Record<ReviewState, string> = {
  pending: 'Sin revisar',
  received: 'Recibido',
  approved: 'Conforme',
  observed: 'Con observaciones',
};

export const MAX_NOTE_LENGTH = 1000;
export const MAX_FOLDER_LENGTH = 120;
export const MAX_FILES_PER_PUBLISH = 30;

const COMPANY_RE = /^[A-Z][A-Z0-9_]{1,39}$/;
const CARD_CODE_RE = /^[A-Za-z0-9_.-]{1,50}$/;

export interface PublicationTarget {
  company: string;
  cardCode: string;
}

/**
 * Third party of the national fund in the portal: NATIONAL_FUND_PORTAL_TARGET="RYAN:C123456"
 * (portal company key, colon, SAP CardCode). Missing or malformed → null (publishing disabled).
 */
export function parseTarget(raw: string | undefined | null): PublicationTarget | null {
  const value = String(raw ?? '').trim();
  const i = value.indexOf(':');
  if (i <= 0) return null;
  const company = value.slice(0, i).trim().toUpperCase();
  const cardCode = value.slice(i + 1).trim();
  if (!COMPANY_RE.test(company) || !CARD_CODE_RE.test(cardCode)) return null;
  return { company, cardCode };
}

/** Folder name typed by a person: trimmed, single spaces, no path characters. '' = invalid. */
export function cleanFolderName(value: unknown): string {
  if (typeof value !== 'string') return '';
  const clean = value.replace(/\s+/g, ' ').trim();
  if (!clean || clean.length > MAX_FOLDER_LENGTH) return '';
  if (/[\\/<>:"|?*\u0000-\u001f]/.test(clean)) return '';
  return clean;
}

export function isReviewState(value: unknown): value is ReviewState {
  return typeof value === 'string' && (REVIEW_STATES as readonly string[]).includes(value);
}

/** The publish permission is a marker, not a menu page (lib/request-general/dashboardRoutes.ts). */
export function isPortalPublishMarkerSubprocess(subprocess: { subprocess_url?: string | null }): boolean {
  return String(subprocess.subprocess_url ?? '').trim().toLowerCase().replace(/\/+$/, '') === PUBLISH_ACCESS_URL;
}
