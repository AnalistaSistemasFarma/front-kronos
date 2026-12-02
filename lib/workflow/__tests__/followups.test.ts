import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { businessDaysUntil, checkCommittedDates, classifyRows, type DateTrackingConfig } from '../followups';

/** Committed dates (2026-11-26, Calidad OLP): the date never changes, a single extension, notices before and when due. */
const cfg: DateTrackingConfig = { id_form_field: 1, date_col: 'due_date', extension_col: 'new_date', status_col: 'status', done_value: 'Cumplida', warn_business_days: 7, single_extension: true };

describe('Workflows · committed dates', () => {
  it('the committed date never changes and the action is never removed; the extension is single, later and before the due date', () => {
    const before = [{ action: 'Comprar equipos', due_date: '2026-12-15', new_date: '' }];
    expect(checkCommittedDates(before, [{ ...before[0], due_date: '2026-12-30' }], cfg, '2026-11-26')).toMatch('no se cambia');
    expect(checkCommittedDates(before, [], cfg, '2026-11-26')).toMatch('no se borra');
    expect(checkCommittedDates(before, [{ ...before[0], new_date: '2026-12-10' }], cfg, '2026-11-26')).toMatch('posterior');
    expect(checkCommittedDates(before, [{ ...before[0], new_date: '2027-01-15' }], cfg, '2026-12-20')).toMatch('antes de que venza');
    expect(checkCommittedDates(before, [{ ...before[0], new_date: '2027-01-15' }], cfg, '2026-11-26')).toBeNull();
    const extended = [{ ...before[0], new_date: '2027-01-15' }];
    expect(checkCommittedDates(extended, [{ ...before[0], new_date: '2027-02-15' }], cfg, '2026-11-26')).toMatch('una prórroga');
    expect(checkCommittedDates([], [{ action: 'Nueva', due_date: '2026-12-20' }], cfg, '2026-11-26')).toBeNull();
  });

  it('business days skip weekends and Colombian holidays', () => {
    expect(businessDaysUntil('2026-11-27', '2026-11-30')).toBe(1); // Friday → Monday
    expect(businessDaysUntil('2026-12-07', '2026-12-09')).toBe(1); // December 8 is a holiday
    expect(businessDaysUntil('2026-11-30', '2026-11-27')).toBe(-1);
  });

  it('classifies overdue and due-soon rows (uses the extension when present) and skips done ones', () => {
    const rows = [
      { action: 'Vencida', due_date: '2026-11-20' },
      { action: 'Prorrogada', due_date: '2026-11-20', new_date: '2026-12-01' },
      { action: 'Lejana', due_date: '2027-03-01' },
      { action: 'Hecha', due_date: '2026-11-01', status: 'Cumplida' },
    ];
    const c = classifyRows(rows, cfg, '2026-11-26');
    expect(c.overdue.map((r) => r.label)).toEqual(['Vencida']);
    expect(c.dueSoon.map((r) => [r.label, r.extended])).toEqual([['Prorrogada', true]]);
  });

  it('SQL: TEST and PROD equal with a guard, only additive, daily job seeded and rollback behind a flag', () => {
    const root = path.resolve(__dirname, '../../..');
    const read = (p: string) => readFileSync(path.join(root, p), 'utf8');
    const test = read('prisma/manual/2026-11-26-workflow-followups-TEST.sql');
    const prod = read('prisma/manual/2026-11-26-workflow-followups-PROD.sql');
    const rollback = read('prisma/manual/2026-11-26-workflow-followups-rollback.sql');
    const body = (s: string) => s.slice(s.indexOf('BEGIN TRY'));
    expect(body(test)).toBe(body(prod));
    expect(prod.indexOf("DB_NAME() <> N'KRONOSDB'")).toBeLessThan(prod.indexOf('BEGIN TRY'));
    expect(body(prod)).toContain("job_type = N'workflow_followups'");
    expect(body(prod)).not.toMatch(/DROP |DELETE FROM|UPDATE dbo\./);
    expect(rollback).toContain("SESSION_CONTEXT(N'workflow_followups_rollback_accepts_loss')");
  });
});
