import { describe, expect, it } from 'vitest';
import { buildDashboardExtras, isPriorityCase, type DashboardRow } from '../dashboard';

const NOW = new Date(2026, 11, 17, 10, 0, 0);

function row(partial: Partial<DashboardRow> & { id: number }): DashboardRow {
  return {
    consecutive: `#${partial.id}`,
    company: 'OLP',
    drug: null,
    open: true,
    daysOpen: 1,
    serious: false,
    classification: 'unclassified',
    caseStatus: 'received',
    owners: 'Daniel Quiroga',
    lastUpdate: null,
    ...partial,
  };
}

describe('isPriorityCase', () => {
  it('lets the Pharmacovigilance classification win over the reporter', () => {
    expect(isPriorityCase({ classification: 'serious', serious: false })).toBe(true);
    expect(isPriorityCase({ classification: 'unclassified', serious: true })).toBe(true);
    expect(isPriorityCase({ classification: 'non_serious', serious: true })).toBe(false);
    expect(isPriorityCase({ classification: 'unclassified', serious: false })).toBe(false);
  });
});

describe('buildDashboardExtras', () => {
  const rows = [
    row({ id: 1, daysOpen: 3, drug: 'Cetrazona' }),
    row({ id: 2, daysOpen: 10, drug: 'cetrazona ', serious: true }),
    row({ id: 3, daysOpen: 20, drug: 'Tetramitrozon', classification: 'non_serious', serious: true, owners: 'Diana Lozano' }),
    row({ id: 4, daysOpen: 40, caseStatus: 'info_requested', classification: 'non_serious' }),
    row({ id: 5, open: false, daysOpen: 5, caseStatus: 'closed_valid', lastUpdate: new Date(2026, 11, 2).toISOString() }),
    row({ id: 6, open: false, daysOpen: 5, caseStatus: 'closed_invalid', lastUpdate: new Date(2026, 10, 20).toISOString() }),
  ];
  const extras = buildDashboardExtras(rows, NOW);

  it('buckets open cases by age', () => {
    expect(extras.ageBuckets.map((b) => b.count)).toEqual([1, 1, 1, 1]);
    expect(extras.overdueOpen).toBe(2);
  });

  it('groups drugs ignoring case and spaces', () => {
    expect(extras.topDrugs[0]).toEqual({ drug: 'Cetrazona', count: 2 });
  });

  it('lists attention cases: serious first, then info requested, then overdue', () => {
    expect(extras.attention.map((a) => [a.id, a.reason])).toEqual([
      [2, 'serious'],
      [4, 'info_requested'],
      [3, 'overdue'],
    ]);
    expect(extras.attentionTotal).toBe(3);
  });

  it('counts open load per owner and closures this month', () => {
    expect(extras.byOwner[0]).toEqual({ owner: 'Daniel Quiroga', open: 3, overdue: 1 });
    expect(extras.byOwner[1]).toEqual({ owner: 'Diana Lozano', open: 1, overdue: 1 });
    expect(extras.closedThisMonth).toBe(1);
    expect(extras.unclassifiedOpen).toBe(2);
  });
});
