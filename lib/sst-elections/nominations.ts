import type { NominationReview } from './constants';
import type { NominationRow } from './db';
import { cleanText } from './input';
import { nameMatches, nameWords, normalizeEmail } from './voters';

/**
 * Nominations stage (pure, unit tested): validation of what the public form sends and the grouping SST
 * reviews. Several workers may propose the same colleague, written in different ways: they are grouped
 * by the person of the voter list they match (or by the name when nobody matches).
 */

export type NominationFields =
  | { kind: 'self'; contactEmail: string | null }
  | { kind: 'other'; nomineeName: string; nomineeArea: string | null; contactEmail: string | null };

export function parseNominationFields(body: Record<string, unknown>): { value: NominationFields } | { error: string } {
  const rawEmail = typeof body.email === 'string' ? body.email.trim() : '';
  const contactEmail = normalizeEmail(rawEmail);
  if (rawEmail && !contactEmail) return { error: 'El correo no es válido.' };
  if (body.kind === 'self') return { value: { kind: 'self', contactEmail } };
  if (body.kind !== 'other') return { error: 'Elija si se postula usted o postula a otra persona.' };
  const nomineeName = cleanText(body.nomineeName, 150);
  if (!nomineeName || nameWords(nomineeName).length < 2) return { error: 'Escriba el nombre y el apellido de la persona que postula.' };
  const nomineeArea = cleanText(body.nomineeArea, 120);
  if (!nomineeArea) return { error: 'Escriba el área o el cargo de la persona que postula, para que SST la ubique.' };
  return { value: { kind: 'other', nomineeName: nomineeName.replace(/\s+/g, ' '), nomineeArea, contactEmail } };
}

export type ListedVoter = { id: number; fullName: string; area: string | null };

export type NominationGroup = {
  key: string;
  /** Name of the voter list when the person was recognized, otherwise the first name typed. */
  name: string;
  area: string | null;
  /** The person is in the voter list (recognized by the system). */
  inList: boolean;
  /** Typed names that match more than one person of the list (SST decides). */
  ambiguous: boolean;
  selfNominated: boolean;
  /** How many workers nominated this person (including themselves). */
  count: number;
  ids: number[];
  /** E-mails left by the person when they stood for election themselves. */
  contactEmails: string[];
  /** Other ways the name was written (SST checks they are the same person). */
  typedNames: string[];
  review: NominationReview;
  candidateId: number | null;
};

/** The only voter whose listed name contains every typed word, or 'many' / null. */
function matchVoter(typed: string, voters: ListedVoter[]): ListedVoter | 'many' | null {
  let found: ListedVoter | null = null;
  for (const v of voters) {
    if (!nameMatches(typed, v.fullName)) continue;
    if (found) return 'many';
    found = v;
  }
  return found;
}

function reviewOf(rows: NominationRow[]): { review: NominationReview; candidateId: number | null } {
  const accepted = rows.find((r) => r.review === 'accepted');
  if (accepted) return { review: 'accepted', candidateId: accepted.candidateId };
  if (rows.every((r) => r.review === 'rejected')) return { review: 'rejected', candidateId: null };
  return { review: 'pending', candidateId: null };
}

const REVIEW_ORDER: Record<NominationReview, number> = { pending: 0, accepted: 1, rejected: 2 };

/** Groups the nominations by person: pending first, then the most nominated. */
export function groupNominations(rows: NominationRow[], voters: ListedVoter[]): NominationGroup[] {
  const byId = new Map(voters.map((v) => [v.id, v]));
  const groups = new Map<string, { voter: ListedVoter | null; ambiguous: boolean; rows: NominationRow[] }>();
  for (const row of rows) {
    const listed = row.nomineeVoterId ? byId.get(row.nomineeVoterId) ?? null : null;
    const match = listed ?? matchVoter(row.nomineeName, voters);
    const voter = match && match !== 'many' ? match : null;
    const key = voter ? `v:${voter.id}` : `n:${nameWords(row.nomineeName).sort().join(' ')}`;
    const g = groups.get(key) ?? { voter, ambiguous: false, rows: [] };
    if (match === 'many') g.ambiguous = true;
    g.rows.push(row);
    groups.set(key, g);
  }
  const out: NominationGroup[] = [];
  for (const [key, g] of groups) {
    const first = g.rows[0];
    const typed = [...new Set(g.rows.filter((r) => r.kind === 'other').map((r) => r.nomineeName))];
    out.push({
      key,
      name: g.voter?.fullName ?? first.nomineeName,
      area: g.voter?.area ?? g.rows.find((r) => r.nomineeArea)?.nomineeArea ?? null,
      inList: Boolean(g.voter),
      ambiguous: g.ambiguous,
      selfNominated: g.rows.some((r) => r.kind === 'self'),
      count: g.rows.length,
      ids: g.rows.map((r) => r.id),
      contactEmails: [...new Set(g.rows.filter((r) => r.kind === 'self' && r.contactEmail).map((r) => r.contactEmail as string))],
      typedNames: g.voter ? typed.filter((t) => t !== g.voter?.fullName) : typed.slice(1),
      ...reviewOf(g.rows),
    });
  }
  return out.sort((a, b) => REVIEW_ORDER[a.review] - REVIEW_ORDER[b.review] || b.count - a.count || a.name.localeCompare(b.name, 'es'));
}
