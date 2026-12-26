import { describe, expect, it } from 'vitest';
import { AGENDA_SORT, buildAgenda, monthLabel, plannedEndOf, rowDateOf, rowStateOf } from '../portfolio-agenda';
import { OVERDUE_KEY, readOverduePref, writeOverduePref } from '../portfolio-prefs';
import { EMPTY_PORTFOLIO_FILTER } from '../schedule-rules';
import { serializePortfolioState } from '../portfolio-state';
import { scheduleDtoOf } from '../schedule';
import type { ProjectScheduleDto, ProyectoResumenDto } from '../tipos';

const TODAY = '2026-12-25';
let nextId = 1;
function project(name: string, schedule?: Partial<ProjectScheduleDto>, extra: Partial<ProyectoResumenDto> = {}): ProyectoResumenDto {
  return {
    idProject: nextId++,
    name,
    archived: false,
    ...(schedule ? { schedule: { startDate: '2026-01-01', plannedEndDate: '2027-01-10', actualEndDate: null, status: 'in_progress', progress: 40, health: 'on_track', today: TODAY, ...schedule } } : {}),
    ...extra,
  } as ProyectoResumenDto;
}
const names = (list: ProyectoResumenDto[]) => list.map((p) => p.name);

describe('portfolio agenda', () => {
  const projects = [
    project('feb', { plannedEndDate: '2027-02-01' }),
    project('late-new', { plannedEndDate: '2026-12-20', health: 'delayed' }),
    project('dec', { plannedEndDate: '2026-12-25' }),
    project('late-old', { plannedEndDate: '2026-10-01', health: 'delayed' }),
    project('missing', { plannedEndDate: '2026-11-01', plannedEndMissing: true, datesSuggested: true, health: 'delayed' }),
    project('no-schedule'),
    project('cancelled', { status: 'cancelled', health: 'closed', actualEndDate: '2026-05-01' }),
    project('finished', { status: 'finished', health: 'closed', actualEndDate: '2026-12-02' }),
    project('jan', { plannedEndDate: '2027-01-31' }),
  ];
  const agenda = buildAgenda(projects, TODAY);

  it('puts the oldest overdue first and the rest by month', () => {
    expect(names(agenda.overdue)).toEqual(['late-old', 'late-new']);
    expect(agenda.months.map((m) => [m.label, names(m.items)])).toEqual([
      ['Vencen en diciembre', ['dec']],
      ['Vencen en enero de 2027', ['jan']],
      ['Vencen en febrero de 2027', ['feb']],
    ]);
  });

  it('never hides a project nor uses a proposed date as if it were real', () => {
    expect(names(agenda.noDate).sort()).toEqual(['missing', 'no-schedule']);
    const missing = projects[4];
    expect(plannedEndOf(missing)).toBeNull();
    expect(rowDateOf(missing)).toBeNull();
    expect(rowStateOf(missing, TODAY)).toBeNull();
    const total = agenda.overdue.length + agenda.months.reduce((n, m) => n + m.items.length, 0) + agenda.noDate.length + agenda.closed.length;
    expect(total).toBe(projects.length);
  });

  it('keeps finished and cancelled together, the last closed first', () => {
    expect(names(agenda.closed)).toEqual(['finished', 'cancelled']);
    expect(rowStateOf(projects[6], TODAY)?.text).toBe('Cancelado');
    expect(rowDateOf(projects[7])).toBe('2026-12-02');
  });

  it('reads the health of the application instead of comparing dates', () => {
    expect(buildAgenda([project('x', { plannedEndDate: '2026-12-01', health: 'on_track' })], TODAY).overdue).toEqual([]);
    expect(rowStateOf(project('x', { plannedEndDate: '2026-12-24', health: 'delayed' }), TODAY)).toEqual({ text: '1 día de atraso', tone: 'late' });
    expect(rowStateOf(project('x', { health: 'at_risk' }), TODAY)).toEqual({ text: 'En riesgo', tone: 'risk' });
    expect(rowStateOf(project('x', { status: 'on_hold' }), TODAY)?.text).toBe('En pausa');
    expect(rowStateOf(project('x', { plannedEndDate: TODAY }), TODAY)?.text).toBe('Vence hoy');
    expect(rowStateOf(project('x', {}), TODAY)).toBeNull();
    expect(rowStateOf(project('x', { health: 'delayed' }, { archived: true }), TODAY)).toBeNull();
  });

  it('says the year only when it is another one', () => {
    expect(monthLabel('2026-12', TODAY)).toBe('Vencen en diciembre');
    expect(monthLabel('2027-01', TODAY)).toBe('Vencen en enero de 2027');
  });
});

describe('planned end missing in the database', () => {
  const row = { start_date: null, planned_end_date: null, actual_end_date: null, status: 'in_progress', progress_override: null, dates_suggested: false, created_at: new Date('2026-12-01T12:00:00Z') };
  it('is marked, while a stored suggestion is not', () => {
    expect(scheduleDtoOf(row, [], TODAY)).toMatchObject({ plannedEndMissing: true, datesSuggested: true });
    expect(scheduleDtoOf({ ...row, start_date: new Date('2026-12-01'), planned_end_date: new Date('2026-12-31'), dates_suggested: true }, [], TODAY)).toMatchObject({
      plannedEndMissing: false,
      datesSuggested: true,
    });
  });
});

describe('order in the URL and stored choice', () => {
  const state = { view: 'cards', zoom: 'mes', scope: 'active', search: '', filter: EMPTY_PORTFOLIO_FILTER } as const;
  it('leaves out the usual order of each screen', () => {
    expect(serializePortfolioState({ ...state, sort: 'end' }, '', AGENDA_SORT)).toBe('');
    expect(serializePortfolioState({ ...state, sort: 'priority' }, '', AGENDA_SORT)).toBe('sort=priority');
    expect(serializePortfolioState({ ...state, sort: 'priority' })).toBe('');
    expect(serializePortfolioState({ ...state, sort: 'end' })).toBe('sort=end');
  });
  it('remembers the overdue group and survives a blocked storage', () => {
    const data = new Map<string, string>();
    const storage = { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v) };
    expect(readOverduePref(storage)).toBe('some');
    writeOverduePref('collapsed', storage);
    expect(data.get(OVERDUE_KEY)).toBe('collapsed');
    expect(readOverduePref(storage)).toBe('collapsed');
    const blocked = { getItem: () => { throw new Error('blocked'); }, setItem: () => { throw new Error('blocked'); } };
    expect(readOverduePref(blocked)).toBe('some');
    expect(() => writeOverduePref('all', blocked)).not.toThrow();
  });
});
