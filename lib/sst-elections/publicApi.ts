import { NextResponse } from 'next/server';
import { readClientOrigin } from '../chat/client-origin';
import { SgcRateLimiter, type SgcRateRule } from '../sgc/rateLimit';
import { COMMITTEES } from './constants';
import type { CandidateRow, ElectionRow } from './db';
import { isVotingOpen } from './input';

/** Shared pieces of the public voting routes (/api/public/sst-elections/<code>/…). */

export const PUBLIC_CODE_RE = /^[a-z2-9]{10}$/;

const limiter: SgcRateLimiter =
  ((globalThis as Record<string, unknown>).__sstElectionsLimiter as SgcRateLimiter | undefined) ??
  ((globalThis as Record<string, unknown>).__sstElectionsLimiter = new SgcRateLimiter(20_000));

/**
 * A whole plant votes at the same time from one public IP, so no rule may stop voters because they share
 * a network. The IP rules are only flood ceilings, far above a full plant voting in the same minute; the
 * real protection is per document (identify) and per voter (vote).
 */
export const PUBLIC_RULES = {
  readFlood: { max: 6000, windowMs: 60_000 },
  photoFlood: { max: 20_000, windowMs: 60_000 },
  identifyFlood: { max: 3000, windowMs: 60_000 },
  /** Failed identifications of the same document (anyone trying to guess a name). */
  documentFailures: { max: 5, windowMs: 30 * 60_000 },
  /** Attempts of the same voter, counted after the signed permission is verified. */
  votePerVoter: { max: 20, windowMs: 10 * 60_000 },
  /** Same for the nominations stage. */
  nominatePerVoter: { max: 20, windowMs: 10 * 60_000 },
} as const satisfies Record<string, SgcRateRule>;

export function clientIp(req: Request): string {
  return readClientOrigin(req).clientIp ?? 'unknown';
}

/** 429 when the key went over the rule, otherwise null. */
export function limited(key: string, rule: SgcRateRule, message = 'Demasiados intentos. Espere unos minutos e intente de nuevo.'): NextResponse | null {
  const d = limiter.check(key, rule, Date.now());
  if (d.allowed) return null;
  return NextResponse.json({ error: message }, { status: 429, headers: { 'Retry-After': String(d.retryAfterSeconds) } });
}

/** Failed identifications per document, kept apart from the request limits. */
const failures = new Map<string, number[]>();

export function tooManyFailures(key: string, rule: SgcRateRule): boolean {
  const since = Date.now() - rule.windowMs;
  const list = (failures.get(key) ?? []).filter((t) => t > since);
  if (list.length === 0) failures.delete(key);
  else failures.set(key, list);
  return list.length >= rule.max;
}

export function recordFailure(key: string): void {
  const list = failures.get(key) ?? [];
  list.push(Date.now());
  failures.set(key, list.slice(-20));
  if (failures.size > 20_000) failures.delete(failures.keys().next().value as string);
}

export const NO_STORE = { 'Cache-Control': 'no-store' } as const;

/** What the public page may know about an election (no voter data, no partial results). */
export function publicElection(e: ElectionRow, candidates: CandidateRow[]) {
  return {
    code: e.publicCode,
    company: e.company,
    committee: e.committee,
    committeeLabel: COMMITTEES[e.committee].label,
    committeeShort: COMMITTEES[e.committee].short,
    committeeDescription: COMMITTEES[e.committee].description,
    title: e.title,
    description: e.description,
    periodLabel: e.periodLabel,
    seats: e.seats,
    status: e.status,
    opensAt: e.opensAt,
    closesAt: e.closesAt,
    votingOpen: isVotingOpen(e),
    nominationsOpen: e.status === 'nominations',
    serverTime: new Date().toISOString(),
    candidates: candidates.map((c) => ({
      id: c.id,
      fullName: c.fullName,
      area: c.area,
      position: c.position,
      proposal: c.proposal,
      photoUrl: c.hasPhoto ? `/api/public/sst-elections/${e.publicCode}/photo/${c.id}?v=${c.photoVersion}` : null,
    })),
  };
}

export type PublicElection = ReturnType<typeof publicElection>;
