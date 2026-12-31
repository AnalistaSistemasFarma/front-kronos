import 'server-only';
import { createHmac, timingSafeEqual } from 'node:crypto';

/**
 * Signed link of the home screen icon of an agent.
 *
 * The phone can ask for the icon without cookies, so the link itself carries the permission: one agent,
 * one version of its image, one size and an end date. Same method as lib/chat/gif.ts: a key derived from
 * NEXTAUTH_SECRET for this purpose only. Without the secret nothing is signed and nothing is accepted.
 */
const KEY_PURPOSE = 'synerlink-agent-app-icon-v1';
const MIN_SECRET_LENGTH = 16;
const MAX_TOKEN_LENGTH = 200;
const DAY_SECONDS = 86_400;

export const ICON_VARIANTS = ['180', '192', '512', 'maskable-512'] as const;
export type IconVariant = (typeof ICON_VARIANTS)[number];

export interface IconClaims {
  idAgent: number;
  /** Version of the image (lib/agent-app/image.ts). It changes with the photo. */
  version: string;
  variant: IconVariant;
}

type Env = Record<string, string | undefined>;

function key(env: Env): Buffer | null {
  const secret = env.NEXTAUTH_SECRET ?? '';
  if (secret.length < MIN_SECRET_LENGTH) return null;
  return createHmac('sha256', secret).update(KEY_PURPOSE).digest();
}

const sign = (payload: string, secretKey: Buffer) => createHmac('sha256', secretKey).update(payload).digest();

/**
 * End of the next UTC day: every link lives between 24 and 48 hours. Enough for an install that the phone
 * finishes later, and the address does not change within a day, so the browser does not see a new icon
 * on each visit.
 */
export function iconExpiry(now: number = Date.now()): number {
  return (Math.floor(now / 1000 / DAY_SECONDS) + 2) * DAY_SECONDS;
}

/** Signed token, or null when the server has no secret (the caller uses the initials instead). */
export function signIconToken(claims: IconClaims, now: number = Date.now(), env: Env = process.env): string | null {
  const secretKey = key(env);
  if (!secretKey) return null;
  const payload = Buffer.from(
    JSON.stringify([claims.idAgent, claims.version, claims.variant, iconExpiry(now)]),
    'utf8'
  ).toString('base64url');
  return `${payload}.${sign(payload, secretKey).toString('base64url')}`;
}

/** Content of a valid token. Null for ANY problem: the caller must not say which one. */
export function readIconToken(token: unknown, now: number = Date.now(), env: Env = process.env): IconClaims | null {
  const secretKey = key(env);
  if (!secretKey || typeof token !== 'string' || token.length > MAX_TOKEN_LENGTH) return null;
  const match = /^([A-Za-z0-9_-]+)\.([A-Za-z0-9_-]{43})$/.exec(token);
  if (!match) return null;
  const received = Buffer.from(match[2], 'base64url');
  const expected = sign(match[1], secretKey);
  if (received.length !== expected.length || !timingSafeEqual(received, expected)) return null;
  try {
    const [idAgent, version, variant, expires] = JSON.parse(Buffer.from(match[1], 'base64url').toString('utf8'));
    if (!Number.isInteger(idAgent) || typeof version !== 'string' || typeof expires !== 'number') return null;
    if (!ICON_VARIANTS.includes(variant) || expires * 1000 <= now) return null;
    return { idAgent, version, variant };
  } catch {
    return null;
  }
}
