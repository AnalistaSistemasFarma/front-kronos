import { createHmac, timingSafeEqual } from 'node:crypto';
import { BALLOT_TOKEN_TTL_MS } from './constants';

/**
 * Short-lived signed permission given after the voter identifies (document + name). It carries the
 * election and the voter row only to mark «already voted» / «already nominated»; the ballot itself is stored
 * WITHOUT any link to the voter (secret vote). Each purpose signs with its own prefix, so a permission to
 * nominate never works to vote and vice versa.
 */

type Purpose = 'ballot' | 'nominate';

function mac(secret: string, purpose: Purpose, payload: string): string {
  return createHmac('sha256', secret).update(`sst-${purpose}:${payload}`).digest('base64url');
}

function create(purpose: Purpose, secret: string, electionId: number, voterId: number, now: number): string {
  const payload = `${electionId}.${voterId}.${now + BALLOT_TOKEN_TTL_MS}`;
  return `${payload}.${mac(secret, purpose, payload)}`;
}

function verify(purpose: Purpose, secret: string, token: unknown, electionId: number, now: number): { electionId: number; voterId: number } | null {
  if (typeof token !== 'string' || token.length > 200) return null;
  const parts = token.split('.');
  if (parts.length !== 4) return null;
  const [e, v, exp, sig] = parts;
  if (!/^\d+$/.test(e) || !/^\d+$/.test(v) || !/^\d+$/.test(exp)) return null;
  const expected = Buffer.from(mac(secret, purpose, `${e}.${v}.${exp}`));
  const given = Buffer.from(sig);
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return null;
  if (Number(e) !== electionId || Number(exp) < now) return null;
  return { electionId: Number(e), voterId: Number(v) };
}

export function createBallotToken(secret: string, electionId: number, voterId: number, now = Date.now()): string {
  return create('ballot', secret, electionId, voterId, now);
}

/** { electionId, voterId } when the token is valid, of this election and not expired; otherwise null. */
export function verifyBallotToken(secret: string, token: unknown, electionId: number, now = Date.now()): { electionId: number; voterId: number } | null {
  return verify('ballot', secret, token, electionId, now);
}

/** Permission to send one nomination (nominations stage). */
export function createNominationToken(secret: string, electionId: number, voterId: number, now = Date.now()): string {
  return create('nominate', secret, electionId, voterId, now);
}

export function verifyNominationToken(secret: string, token: unknown, electionId: number, now = Date.now()): { electionId: number; voterId: number } | null {
  return verify('nominate', secret, token, electionId, now);
}
