/**
 * Step-up unlock token for the agent audit module.
 *
 * After the module PIN is verified, the server sets a short-lived httpOnly cookie that
 * carries these signed claims:
 *   - u: the user id of the session (dbo.user.id);
 *   - a: the `authAt` of the session JWT (sign-in time), so a new sign-in or a sign-out
 *        invalidates the unlock;
 *   - e: expiry (epoch ms), 15 minutes after the unlock;
 *   - f: fingerprint of the configured PIN hash, so changing or removing the PIN
 *        invalidates every open unlock (checked on the Node side, see step-up.ts).
 *
 * Signed with HMAC-SHA256 under a key derived from NEXTAUTH_SECRET. Only WebCrypto is used,
 * so the same code runs in the middleware (Edge runtime) and in route handlers (Node).
 */

export const AGENT_AUDIT_STEP_UP_COOKIE = 'agent_audit_unlock';
export const AGENT_AUDIT_STEP_UP_TTL_MS = 15 * 60_000;

const KEY_LABEL = 'synerlink/agent-audit-step-up/v1';
const MAX_TOKEN_LENGTH = 1024;

export interface StepUpClaims {
  userId: string;
  authAt: number;
  expiresAt: number;
  pinFingerprint: string;
}

const encoder = new TextEncoder();
const keyCache = new Map<string, Promise<CryptoKey>>();

function toBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(value: string): Uint8Array<ArrayBuffer> | null {
  if (!/^[A-Za-z0-9_-]*$/.test(value)) return null;
  try {
    const padded = value.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (value.length % 4)) % 4);
    const binary = atob(padded);
    const out = new Uint8Array(new ArrayBuffer(binary.length));
    for (let i = 0; i < binary.length; i += 1) out[i] = binary.charCodeAt(i);
    return out;
  } catch {
    return null;
  }
}

/** HMAC key derived from the app secret with a fixed label (never the raw secret). */
function signingKey(secret: string): Promise<CryptoKey> {
  let cached = keyCache.get(secret);
  if (!cached) {
    cached = (async () => {
      const master = await crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
      const derived = new Uint8Array(await crypto.subtle.sign('HMAC', master, encoder.encode(KEY_LABEL)));
      return crypto.subtle.importKey('raw', derived, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
    })();
    keyCache.set(secret, cached);
  }
  return cached;
}

export async function signStepUpToken(claims: StepUpClaims, secret: string): Promise<string> {
  if (!secret) throw new Error('Missing signing secret');
  const payload = toBase64Url(
    encoder.encode(JSON.stringify({ v: 1, u: claims.userId, a: claims.authAt, e: claims.expiresAt, f: claims.pinFingerprint }))
  );
  const signature = new Uint8Array(await crypto.subtle.sign('HMAC', await signingKey(secret), encoder.encode(payload)));
  return `${payload}.${toBase64Url(signature)}`;
}

export interface StepUpExpectation {
  userId: string;
  authAt: number;
  now: number;
  /** When given, the token must carry this PIN fingerprint (Node side only). */
  pinFingerprint?: string;
}

/** Verified claims, or null when the token is missing, tampered, expired or bound elsewhere. */
export async function verifyStepUpToken(
  token: string | null | undefined,
  secret: string | null | undefined,
  expected: StepUpExpectation
): Promise<StepUpClaims | null> {
  if (!token || !secret || token.length > MAX_TOKEN_LENGTH || !expected.userId) return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [payload, signaturePart] = parts;
  const signature = fromBase64Url(signaturePart);
  const payloadBytes = fromBase64Url(payload);
  if (!signature || !payloadBytes) return null;

  let valid = false;
  try {
    valid = await crypto.subtle.verify('HMAC', await signingKey(secret), signature, encoder.encode(payload));
  } catch {
    return null;
  }
  if (!valid) return null;

  let raw: unknown;
  try {
    raw = JSON.parse(new TextDecoder().decode(payloadBytes));
  } catch {
    return null;
  }
  const c = raw as { v?: unknown; u?: unknown; a?: unknown; e?: unknown; f?: unknown };
  if (c.v !== 1 || typeof c.u !== 'string' || typeof c.a !== 'number' || typeof c.e !== 'number' || typeof c.f !== 'string') {
    return null;
  }
  const claims: StepUpClaims = { userId: c.u, authAt: c.a, expiresAt: c.e, pinFingerprint: c.f };

  if (claims.userId !== expected.userId) return null;
  if (claims.authAt !== expected.authAt) return null;
  if (claims.expiresAt <= expected.now) return null;
  // A token can never promise more than the TTL (guards against a clock or code mistake).
  if (claims.expiresAt - expected.now > AGENT_AUDIT_STEP_UP_TTL_MS + 60_000) return null;
  if (expected.pinFingerprint !== undefined && claims.pinFingerprint !== expected.pinFingerprint) return null;
  return claims;
}

/** Session binding read from the NextAuth JWT: user id and sign-in time (0 for old sessions). */
export function sessionBinding(token: Record<string, unknown> | null | undefined): { userId: string; authAt: number } | null {
  if (!token) return null;
  const userId =
    (typeof token.kronosUserId === 'string' && token.kronosUserId) || (typeof token.sub === 'string' && token.sub) || '';
  if (!userId) return null;
  const authAt = typeof token.authAt === 'number' && Number.isFinite(token.authAt) ? token.authAt : 0;
  return { userId, authAt };
}
