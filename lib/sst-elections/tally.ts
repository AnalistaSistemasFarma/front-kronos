/**
 * Count of a closed election: votes per candidate, blank votes and participation. The `seats` most voted
 * are principals and the next `seats` alternates; a tie on the border of a group is flagged so SST decides
 * it by the committee rules. Pure (unit tested).
 */

export type TallyCandidate = { id: number; fullName: string; votes: number };

export type TallyRow = TallyCandidate & {
  rank: number;
  role: 'principal' | 'alternate' | null;
  share: number;
  tie: boolean;
};

export type Tally = {
  rows: TallyRow[];
  blank: number;
  total: number;
  enabled: number;
  participation: number;
  hasTie: boolean;
};

export function tally(candidates: TallyCandidate[], blank: number, enabled: number, seats: number): Tally {
  const total = candidates.reduce((s, c) => s + c.votes, 0) + blank;
  const sorted = [...candidates].sort((a, b) => b.votes - a.votes || a.fullName.localeCompare(b.fullName, 'es'));
  const rows: TallyRow[] = sorted.map((c, i) => {
    const rank = sorted.findIndex((x) => x.votes === c.votes) + 1;
    const role = c.votes > 0 && i < seats ? 'principal' : c.votes > 0 && i < seats * 2 ? 'alternate' : null;
    return { ...c, rank, role, share: total ? c.votes / total : 0, tie: false };
  });
  // A tie that crosses the principal/alternate border or the last elected place.
  for (const border of [seats, seats * 2]) {
    const inside = rows[border - 1];
    const outside = rows[border];
    if (inside && outside && inside.votes > 0 && inside.votes === outside.votes) {
      for (const r of rows) if (r.votes === inside.votes) r.tie = true;
    }
  }
  return {
    rows,
    blank,
    total,
    enabled,
    participation: enabled ? total / enabled : 0,
    hasTie: rows.some((r) => r.tie),
  };
}
