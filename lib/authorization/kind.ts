/**
 * Authorization kind switch (2026-12-12, Juan Fonseca: "classify the authorizations with a small
 * switch: signature, in this case legal, or authorizations from other areas").
 *
 * - `signature`: Orion document flow, the legal area's work: an authorization to sign a document
 *   (isFirmaAuthorizationItem) or a document validation (isOrionReviewResolution).
 * - `other`: every other authorization (purchases, sales, payments, workflows of other areas).
 *
 * Pure and client-side: the list already has these two flags per row, so no query changes.
 */
export const AUTHORIZATION_KINDS = ['', 'signature', 'other'] as const;
export type AuthorizationKind = (typeof AUTHORIZATION_KINDS)[number];

export interface AuthorizationKindFlags {
  isFirma: boolean;
  isReview: boolean;
}

export function isAuthorizationKind(value: unknown): value is AuthorizationKind {
  return typeof value === 'string' && (AUTHORIZATION_KINDS as readonly string[]).includes(value);
}

export function kindOf(item: AuthorizationKindFlags): Exclude<AuthorizationKind, ''> {
  return item.isFirma || item.isReview ? 'signature' : 'other';
}

/** '' = all kinds. */
export function matchesKind(item: AuthorizationKindFlags, kind: AuthorizationKind): boolean {
  return kind === '' || kindOf(item) === kind;
}

/** How many rows of each kind, for the switch labels. */
export function countByKind(items: readonly AuthorizationKindFlags[]): Record<AuthorizationKind, number> {
  let signature = 0;
  for (const item of items) if (kindOf(item) === 'signature') signature += 1;
  return { '': items.length, signature, other: items.length - signature };
}
