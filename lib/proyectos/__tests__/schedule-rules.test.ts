import { describe, expect, it } from 'vitest';
import {
  computeHealth,
  computeScheduleProgress,
  effectiveProgress,
  elapsedFraction,
  EMPTY_PORTFOLIO_FILTER,
  initialStatus,
  matchesPortfolioFilter,
  normalizeProjectSchedule,
  portfolioKpis,
  scheduleChanges,
  statusFromDb,
  suggestScheduleDefaults,
  taskWeight,
  type PortfolioItem,
  type ProjectScheduleValues,
  type ScheduleTask,
} from '../schedule-rules';

const task = (startDate: string, endDate: string, status = 'pendiente', progress: number | null = null, isMilestone = false): ScheduleTask => ({
  startDate,
  endDate,
  status,
  progress,
  isMilestone,
});

describe('progress computed from the schedule tasks', () => {
  it('no tasks: no computed progress', () => {
    expect(computeScheduleProgress([])).toBeNull();
  });

  it('a done task counts 100 % whatever its progress field says', () => {
    expect(computeScheduleProgress([task('2026-12-01', '2026-12-10', 'hecha', 20)])).toBe(100);
  });

  it('weighted by duration: a long task moves the project more than a short one', () => {
    // 10 days at 50 % + 1 day at 100 %: (5 + 1) / 11 = 54.5 % -> 55
    const tasks = [task('2026-12-01', '2026-12-10', 'en_curso', 50), task('2026-12-11', '2026-12-11', 'hecha')];
    expect(computeScheduleProgress(tasks)).toBe(55);
    // By count: (50 + 100) / 2 = 75
    expect(computeScheduleProgress(tasks, 'count')).toBe(75);
  });

  it('a milestone weighs one day; empty progress counts as 0; values are clamped', () => {
    expect(taskWeight(task('2026-12-01', '2026-12-30', 'pendiente', null, true))).toBe(1);
    expect(taskWeight(task('2026-12-01', '2026-12-30'))).toBe(30);
    expect(computeScheduleProgress([task('2026-12-01', '2026-12-01', 'pendiente', null)])).toBe(0);
    expect(computeScheduleProgress([task('2026-12-01', '2026-12-01', 'en_curso', 180)])).toBe(100);
  });

  it('effective progress: finished = 100, manual value wins, else computed, else 0', () => {
    expect(effectiveProgress({ status: 'finished', progressOverride: 10, computedProgress: 20 })).toBe(100);
    expect(effectiveProgress({ status: 'in_progress', progressOverride: 35, computedProgress: 80 })).toBe(35);
    expect(effectiveProgress({ status: 'in_progress', progressOverride: 0, computedProgress: 80 })).toBe(0);
    expect(effectiveProgress({ status: 'in_progress', progressOverride: null, computedProgress: 80 })).toBe(80);
    expect(effectiveProgress({ status: 'planned', progressOverride: null, computedProgress: null })).toBe(0);
  });
});

describe('health indicator', () => {
  const p = (progress: number, status: ProjectScheduleValues['status'] = 'in_progress') => ({
    status,
    startDate: '2026-12-01',
    plannedEndDate: '2026-12-10', // 10 days
    progress,
  });

  it('elapsed fraction counts whole days, start and end included', () => {
    expect(elapsedFraction('2026-12-01', '2026-12-10', '2026-11-30')).toBe(0);
    expect(elapsedFraction('2026-12-01', '2026-12-10', '2026-12-05')).toBe(0.5);
    expect(elapsedFraction('2026-12-01', '2026-12-10', '2026-12-10')).toBe(1);
  });

  it('closed projects have no health', () => {
    expect(computeHealth(p(10, 'finished'), '2027-01-01')).toBe('closed');
    expect(computeHealth(p(10, 'cancelled'), '2027-01-01')).toBe('closed');
  });

  it('past the planned end and still open: delayed (also when paused)', () => {
    expect(computeHealth(p(95), '2026-12-11')).toBe('delayed');
    expect(computeHealth(p(95, 'on_hold'), '2026-12-11')).toBe('delayed');
    expect(computeHealth(p(95, 'planned'), '2026-12-11')).toBe('delayed');
  });

  it('80 % of the time elapsed with less than 60 % progress: at risk', () => {
    expect(computeHealth(p(59), '2026-12-08')).toBe('at_risk');
    expect(computeHealth(p(60), '2026-12-08')).toBe('on_track');
  });

  it('half the time elapsed and more than 30 points behind: at risk', () => {
    // 60 % elapsed on 2026-12-06: 29 % progress is 31 points behind.
    expect(computeHealth(p(29), '2026-12-06')).toBe('at_risk');
    expect(computeHealth(p(30), '2026-12-06')).toBe('on_track');
    // Before half the time, a slow start is still on track.
    expect(computeHealth(p(0), '2026-12-04')).toBe('on_track');
  });

  it('on the last planned day it is not delayed yet', () => {
    expect(computeHealth(p(100), '2026-12-10')).toBe('on_track');
  });
});

describe('project dates validation', () => {
  const today = '2026-12-10';

  it('create: start and planned end are required', () => {
    expect(normalizeProjectSchedule({}, null, today).ok).toBe(false);
    expect(normalizeProjectSchedule({ startDate: '2026-12-01' }, null, today).ok).toBe(false);
    expect(normalizeProjectSchedule({ startDate: '2026-13-01', plannedEndDate: '2026-12-31' }, null, today).ok).toBe(false);
  });

  it('create: default status from the start date, no real end, computed progress', () => {
    const a = normalizeProjectSchedule({ startDate: '2026-12-01', plannedEndDate: '2026-12-31' }, null, today);
    expect(a).toEqual({ ok: true, value: { startDate: '2026-12-01', plannedEndDate: '2026-12-31', actualEndDate: null, status: 'in_progress', progressOverride: null } });
    const b = normalizeProjectSchedule({ startDate: '2027-01-05', plannedEndDate: '2027-02-05' }, null, today);
    expect(b.ok && b.value.status).toBe('planned');
    expect(initialStatus(today, today)).toBe('in_progress');
  });

  it('planned end before the start is rejected; more than five years too', () => {
    const r = normalizeProjectSchedule({ startDate: '2026-12-10', plannedEndDate: '2026-12-09' }, null, today);
    expect(r).toEqual({ ok: false, error: 'La fecha de fin planeada no puede ser anterior a la de inicio.' });
    expect(normalizeProjectSchedule({ startDate: '2026-01-01', plannedEndDate: '2032-01-01' }, null, today).ok).toBe(false);
  });

  const base: ProjectScheduleValues = { startDate: '2026-11-01', plannedEndDate: '2026-12-31', actualEndDate: null, status: 'in_progress', progressOverride: null };

  it('edit: only the fields present change; nothing to change is an error', () => {
    expect(normalizeProjectSchedule({}, base, today)).toEqual({ ok: false, error: 'No hay nada que cambiar.' });
    const r = normalizeProjectSchedule({ plannedEndDate: '2027-01-15' }, base, today);
    expect(r.ok && r.value).toEqual({ ...base, plannedEndDate: '2027-01-15' });
  });

  it('finishing without a real end uses today; reopening clears it', () => {
    const fin = normalizeProjectSchedule({ status: 'finished' }, base, today);
    expect(fin.ok && fin.value.actualEndDate).toBe(today);
    const reopened = normalizeProjectSchedule({ status: 'in_progress' }, { ...base, status: 'finished', actualEndDate: '2026-12-05' }, today);
    expect(reopened.ok && reopened.value.actualEndDate).toBeNull();
  });

  it('the real end cannot be before the start nor in the future', () => {
    expect(normalizeProjectSchedule({ status: 'finished', actualEndDate: '2026-10-01' }, base, today).ok).toBe(false);
    expect(normalizeProjectSchedule({ status: 'cancelled', actualEndDate: '2026-12-20' }, base, today).ok).toBe(false);
    const ok = normalizeProjectSchedule({ status: 'cancelled', actualEndDate: '2026-12-02' }, base, today);
    expect(ok.ok && ok.value.actualEndDate).toBe('2026-12-02');
  });

  it('manual progress: integer 0-100 or null', () => {
    expect(normalizeProjectSchedule({ progressOverride: 101 }, base, today).ok).toBe(false);
    expect(normalizeProjectSchedule({ progressOverride: 12.5 }, base, today).ok).toBe(false);
    expect(normalizeProjectSchedule({ progressOverride: '40' }, base, today).ok).toBe(false);
    const r = normalizeProjectSchedule({ progressOverride: 40 }, base, today);
    expect(r.ok && r.value.progressOverride).toBe(40);
    const back = normalizeProjectSchedule({ progressOverride: null }, { ...base, progressOverride: 40 }, today);
    expect(back.ok && back.value.progressOverride).toBeNull();
  });

  it('unknown status is rejected; database values fall back to in_progress', () => {
    expect(normalizeProjectSchedule({ status: 'done' }, base, today).ok).toBe(false);
    expect(statusFromDb('weird')).toBe('in_progress');
    expect(statusFromDb('on_hold')).toBe('on_hold');
  });

  it('lists the changed fields', () => {
    expect(scheduleChanges(base, { ...base, status: 'on_hold' })).toEqual({ status: ['in_progress', 'on_hold'] });
  });
});

describe('dates suggested for existing projects (same rule as the backfill SQL)', () => {
  it('start = created day; planned end = latest task end', () => {
    expect(suggestScheduleDefaults('2026-11-01', ['2026-11-20', '2027-01-15', '2026-12-01'])).toEqual({ startDate: '2026-11-01', plannedEndDate: '2027-01-15' });
  });

  it('no tasks: created day + 30 days', () => {
    expect(suggestScheduleDefaults('2026-11-01', [])).toEqual({ startDate: '2026-11-01', plannedEndDate: '2026-12-01' });
  });

  it('tasks that all end before the creation day: +30 days (never an end before the start)', () => {
    expect(suggestScheduleDefaults('2026-11-01', ['2026-10-15'])).toEqual({ startDate: '2026-11-01', plannedEndDate: '2026-12-01' });
  });

  it('a task ending on the creation day is a valid planned end; invalid dates are ignored', () => {
    expect(suggestScheduleDefaults('2026-11-01', ['2026-11-01', 'not-a-date'])).toEqual({ startDate: '2026-11-01', plannedEndDate: '2026-11-01' });
  });
});

describe('portfolio KPIs and filters', () => {
  const item = (o: Partial<PortfolioItem>): PortfolioItem => ({
    status: 'in_progress',
    health: 'on_track',
    startDate: '2026-11-01',
    plannedEndDate: '2026-12-31',
    actualEndDate: null,
    companyId: 1,
    responsibleIds: ['u1', 'u3'],
    ...o,
  });

  it('counts in progress, delayed, at risk, finished and finished this month', () => {
    const k = portfolioKpis(
      [
        item({}),
        item({ health: 'delayed' }),
        item({ status: 'on_hold', health: 'at_risk' }),
        item({ status: 'finished', health: 'closed', actualEndDate: '2026-12-03' }),
        item({ status: 'finished', health: 'closed', actualEndDate: '2026-11-28' }),
      ],
      '2026-12-10'
    );
    expect(k).toEqual({ inProgress: 2, delayed: 1, atRisk: 1, finished: 2, finishedThisMonth: 1 });
  });

  it('filters by status, health, company, responsible and overlapping date range', () => {
    const a = item({});
    expect(matchesPortfolioFilter(a, EMPTY_PORTFOLIO_FILTER)).toBe(true);
    expect(matchesPortfolioFilter(a, { ...EMPTY_PORTFOLIO_FILTER, statuses: ['planned'] })).toBe(false);
    expect(matchesPortfolioFilter(a, { ...EMPTY_PORTFOLIO_FILTER, healths: ['delayed'] })).toBe(false);
    expect(matchesPortfolioFilter(a, { ...EMPTY_PORTFOLIO_FILTER, companyId: 2 })).toBe(false);
    expect(matchesPortfolioFilter(a, { ...EMPTY_PORTFOLIO_FILTER, responsibleIds: ['u2'] })).toBe(false);
    // Any selected person among the project's responsibles keeps it.
    expect(matchesPortfolioFilter(a, { ...EMPTY_PORTFOLIO_FILTER, responsibleIds: ['u2', 'u3'] })).toBe(true);
    expect(matchesPortfolioFilter(a, { ...EMPTY_PORTFOLIO_FILTER, responsibleIds: ['u1'] })).toBe(true);
    expect(matchesPortfolioFilter(item({ responsibleIds: [] }), { ...EMPTY_PORTFOLIO_FILTER, responsibleIds: ['u1'] })).toBe(false);
    expect(matchesPortfolioFilter(a, { ...EMPTY_PORTFOLIO_FILTER, from: '2026-12-15', to: '2027-01-15' })).toBe(true);
    expect(matchesPortfolioFilter(a, { ...EMPTY_PORTFOLIO_FILTER, from: '2027-01-01' })).toBe(false);
    expect(matchesPortfolioFilter(a, { ...EMPTY_PORTFOLIO_FILTER, to: '2026-10-31' })).toBe(false);
    // A closed project uses its real end for the range.
    expect(matchesPortfolioFilter(item({ status: 'finished', actualEndDate: '2026-11-15' }), { ...EMPTY_PORTFOLIO_FILTER, from: '2026-12-01' })).toBe(false);
  });
});
