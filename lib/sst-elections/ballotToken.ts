import { createHmac, timingSafeEqual } from 'node:crypto';
import { BALLOT_TOKEN_TTL_MS } from './constants';

/**
 * Short-lived signed permission to vote, given after the voter identifies (document + name). It carries the
 * election and the voter row only to mark «already voted»; the ballot itself is stored WITHOUT any link to
 * the voter (secret vote).
 */

function mac(secret: string, payload: string): string {
  return createHmac('sha256', secret).update(`sst-ballot:${payload}`).digest('base64url');
}

export function createBallotToken(secret: string, electionId: number, voterId: number, now = Date.now()): string {
  const payload = `${electionId}.${voterId}.${now + BALLOT_TOKEN_TTL_MS}`;
  return `${payload}.${mac(secret, payload)}`;
}

/** { electionId, voterId } when the token is valid, of this election and not expired; otherwise null. */
export function verifyBallotToken(secret: string, token: unknown, electionId: number, now = Date.now()): { electionId: number; voterId: number } | null {
  if (typeof token !== 'string' || token.length > 200) return null;
  const parts = token.split('.');
  if (parts.length !== 4) return null;
  const [e, v, exp, sig] = parts;
  if (!/^\d+$/.test(e) || !/^\d+$/.test(v) || !/^\d+$/.test(exp)) return null;
  const expected = Buffer.from(mac(secret, `${e}.${v}.${exp}`));
  const given = Buffer.from(sig);
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return null;
  if (Number(e) !== electionId || Number(exp) < now) return null;
  return { electionId: Number(e), voterId: Number(v) };
}
