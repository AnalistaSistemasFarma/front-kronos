/**
 * PORTAL PUBLICATIONS — verification of the token the third-party portal sends (2026-12-29).
 *
 * The portal (gss-landingpage) signs one EdDSA (Ed25519) JWT per call with its PRIVATE key;
 * SynerLink only has the public one (PORTAL_PUBLICATIONS_PUBLIC_KEY). The token carries the
 * portal company key and the SAP CardCode of the third party: SynerLink only answers with
 * publications of that pair, so a portal bug cannot read another third party's documents.
 *
 * Rules (fail closed): alg EdDSA, iss gss-portal, aud synerlink-publications, lifetime ≤ 60 s,
 * known scope, valid company/cardCode, single-use jti (replays are rejected in this process).
 * PURE except for the in-memory replay cache: tested in token.test.ts.
 */
import { createPublicKey, verify, type KeyObject } from 'node:crypto';

export const TOKEN_ISSUER = 'gss-portal';
export const TOKEN_AUDIENCE = 'synerlink-publications';
const MAX_LIFETIME_SECONDS = 60;
const CLOCK_SKEW_SECONDS = 30;

export type PublicationScope = 'publications:read' | 'publications:review';
const SCOPES = new Set<PublicationScope>(['publications:read', 'publications:review']);

const COMPANY_RE = /^[A-Z][A-Z0-9_]{1,39}$/;
const CARD_CODE_RE = /^[A-Za-z0-9_.-]{1,50}$/;
const SUBJECT_RE = /^[A-Za-z0-9_-]{1,64}$/;
const JTI_RE = /^[A-Za-z0-9-]{16,64}$/;

export interface PortalClaims {
  scope: PublicationScope;
  company: string;
  cardCode: string;
  /** Portal user id (audit only). */
  subject: string;
  jti: string;
  exp: number;
}

export type TokenResult = { ok: true; claims: PortalClaims } | { ok: false; reason: string };

let cachedKey: { pem: string; key: KeyObject } | null = null;
function publicKey(pem: string): KeyObject {
  if (cachedKey?.pem !== pem) {
    const key = createPublicKey(pem);
    if (key.asymmetricKeyType !== 'ed25519') throw new Error('Public key is not Ed25519');
    cachedKey = { pem, key };
  }
  return cachedKey.key;
}

/** jti already used → expiry (seconds). Entries are dropped once expired. */
const usedJti = new Map<string, number>();
function claimJti(jti: string, exp: number, now: number): boolean {
  for (const [k, e] of usedJti) if (e + CLOCK_SKEW_SECONDS < now) usedJti.delete(k);
  if (usedJti.has(jti)) return false;
  usedJti.set(jti, exp);
  return true;
}

/** Test hook: forget the used jti values. */
export function resetReplayCacheForTests(): void {
  usedJti.clear();
}

function decodePart(part: string): Record<string, unknown> | null {
  try {
    const value = JSON.parse(Buffer.from(part, 'base64url').toString('utf8')) as unknown;
    return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/** Bearer token from the Authorization header, or ''. */
export function bearerToken(header: string | null): string {
  const m = /^Bearer\s+([A-Za-z0-9_.-]{20,4096})$/i.exec(String(header ?? '').trim());
  return m ? m[1] : '';
}

/**
 * Verifies the token and returns its claims. `expectedScope` must match exactly.
 * `nowSeconds` is injectable for tests.
 */
export function verifyPortalToken(
  token: string,
  publicKeyPem: string,
  expectedScope: PublicationScope,
  nowSeconds: number = Math.floor(Date.now() / 1000)
): TokenResult {
  const parts = token.split('.');
  if (parts.length !== 3) return { ok: false, reason: 'format' };
  const header = decodePart(parts[0]);
  const payload = decodePart(parts[1]);
  if (!header || !payload) return { ok: false, reason: 'format' };
  if (header.alg !== 'EdDSA') return { ok: false, reason: 'alg' };

  let signatureOk = false;
  try {
    signatureOk = verify(
      null,
      Buffer.from(`${parts[0]}.${parts[1]}`),
      publicKey(publicKeyPem),
      Buffer.from(parts[2], 'base64url')
    );
  } catch {
    return { ok: false, reason: 'signature' };
  }
  if (!signatureOk) return { ok: false, reason: 'signature' };

  const { iss, aud, exp, iat, jti, sub, scope, company, cardCode } = payload;
  if (iss !== TOKEN_ISSUER) return { ok: false, reason: 'iss' };
  const audOk = aud === TOKEN_AUDIENCE || (Array.isArray(aud) && aud.length === 1 && aud[0] === TOKEN_AUDIENCE);
  if (!audOk) return { ok: false, reason: 'aud' };
  if (typeof exp !== 'number' || typeof iat !== 'number') return { ok: false, reason: 'time' };
  if (exp - iat > MAX_LIFETIME_SECONDS || exp <= iat) return { ok: false, reason: 'lifetime' };
  if (iat > nowSeconds + CLOCK_SKEW_SECONDS || exp + CLOCK_SKEW_SECONDS < nowSeconds) {
    return { ok: false, reason: 'expired' };
  }
  if (scope !== expectedScope || !SCOPES.has(scope as PublicationScope)) return { ok: false, reason: 'scope' };
  if (typeof company !== 'string' || !COMPANY_RE.test(company)) return { ok: false, reason: 'company' };
  if (typeof cardCode !== 'string' || !CARD_CODE_RE.test(cardCode)) return { ok: false, reason: 'cardCode' };
  if (typeof sub !== 'string' || !SUBJECT_RE.test(sub)) return { ok: false, reason: 'sub' };
  if (typeof jti !== 'string' || !JTI_RE.test(jti)) return { ok: false, reason: 'jti' };
  if (!claimJti(jti, exp, nowSeconds)) return { ok: false, reason: 'replay' };

  return { ok: true, claims: { scope: expectedScope, company, cardCode, subject: sub, jti, exp } };
}
