/**
 * Pure metrics for the pharmacovigilance overview (redesign 2026-12-17).
 * No database access: the inbox route passes the rows it already loaded (unit tested).
 */

/** Open cases older than this many days are flagged as overdue (same threshold as the table). */
export const OVERDUE_DAYS = 15;

export type DashboardRow = {
  id: number;
  consecutive: string | null;
  company: string;
  drug: string | null;
  open: boolean;
  daysOpen: number;
  serious: boolean;
  classification: string;
  caseStatus: string;
  owners: string | null;
  lastUpdate: string | null;
};

export type AttentionReason = 'serious' | 'info_requested' | 'overdue';

export type AttentionItem = {
  id: number;
  consecutive: string | null;
  company: string;
  drug: string | null;
  daysOpen: number;
  reason: AttentionReason;
};

export type DashboardExtras = {
  ageBuckets: { key: string; label: string; count: number }[];
  topDrugs: { drug: string; count: number }[];
  byOwner: { owner: string; open: number; overdue: number }[];
  attention: AttentionItem[];
  attentionTotal: number;
  unclassifiedOpen: number;
  overdueOpen: number;
  closedThisMonth: number;
};

/**
 * Priority case: Pharmacovigilance classified it as serious, or it is still unclassified and the
 * reporter marked it serious. A case classified «No serio» is not a priority even if the
 * reporter said serious (the final classification belongs to Pharmacovigilance).
 */
export function isPriorityCase(r: Pick<DashboardRow, 'classification' | 'serious'>): boolean {
  return r.classification === 'serious' || (r.classification === 'unclassified' && r.serious);
}

const AGE_BUCKETS = [
  { key: 'week', label: '0 a 7 días', max: 7 },
  { key: 'two_weeks', label: '8 a 15 días', max: OVERDUE_DAYS },
  { key: 'month', label: '16 a 30 días', max: 30 },
  { key: 'older', label: 'Más de 30 días', max: Number.POSITIVE_INFINITY },
];

function attentionReason(r: DashboardRow): AttentionReason | null {
  if (!r.open) return null;
  if (isPriorityCase(r)) return 'serious';
  if (r.caseStatus === 'info_requested') return 'info_requested';
  if (r.daysOpen > OVERDUE_DAYS) return 'overdue';
  return null;
}

const REASON_RANK: Record<AttentionReason, number> = { serious: 0, info_requested: 1, overdue: 2 };

export function buildDashboardExtras(rows: DashboardRow[], now: Date, attentionLimit = 6): DashboardExtras {
  const open = rows.filter((r) => r.open);

  const ageBuckets = AGE_BUCKETS.map((b) => ({ key: b.key, label: b.label, count: 0 }));
  for (const r of open) {
    const i = AGE_BUCKETS.findIndex((b) => r.daysOpen <= b.max);
    ageBuckets[i === -1 ? ageBuckets.length - 1 : i].count += 1;
  }

  // Drugs grouped without case or accents; the first spelling seen is shown.
  const drugs = new Map<string, { drug: string; count: number }>();
  for (const r of rows) {
    const name = r.drug?.trim();
    if (!name) continue;
    const key = name.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
    const entry = drugs.get(key) ?? { drug: name, count: 0 };
    entry.count += 1;
    drugs.set(key, entry);
  }
  const topDrugs = [...drugs.values()].sort((a, b) => b.count - a.count || a.drug.localeCompare(b.drug, 'es')).slice(0, 5);

  const owners = new Map<string, { owner: string; open: number; overdue: number }>();
  for (const r of open) {
    const owner = r.owners?.trim() || 'Sin responsable';
    const entry = owners.get(owner) ?? { owner, open: 0, overdue: 0 };
    entry.open += 1;
    if (r.daysOpen > OVERDUE_DAYS) entry.overdue += 1;
    owners.set(owner, entry);
  }
  const byOwner = [...owners.values()].sort((a, b) => b.open - a.open || a.owner.localeCompare(b.owner, 'es'));

  const flagged: AttentionItem[] = [];
  for (const r of open) {
    const reason = attentionReason(r);
    if (reason) flagged.push({ id: r.id, consecutive: r.consecutive, company: r.company, drug: r.drug, daysOpen: r.daysOpen, reason });
  }
  flagged.sort((a, b) => REASON_RANK[a.reason] - REASON_RANK[b.reason] || b.daysOpen - a.daysOpen);

  const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);
  const closedThisMonth = rows.filter((r) => !r.open && r.lastUpdate && new Date(r.lastUpdate) >= monthStart).length;

  return {
    ageBuckets,
    topDrugs,
    byOwner,
    attention: flagged.slice(0, attentionLimit),
    attentionTotal: flagged.length,
    unclassifiedOpen: open.filter((r) => r.classification === 'unclassified').length,
    overdueOpen: open.filter((r) => r.daysOpen > OVERDUE_DAYS).length,
    closedThisMonth,
  };
}
