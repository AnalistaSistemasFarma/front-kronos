/**
 * Project schedule in kronos-mcp (2026-12-10): the replicated progress and health rules match the
 * front (lib/proyectos/schedule-rules.ts), and schedulesOf() stays backward compatible when the
 * database does not have the schedule columns yet.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import type { PrismaClient } from '../../app/generated/prisma/index.js';
import { setPrisma } from '../src/db.js';
import { computeHealth, computeProgress, priorityLabelOf, priorityOf, schedulesOf, type ProjectStatus } from '../src/proyectos/schedule.js';
import * as front from '../../lib/proyectos/schedule-rules';
import * as frontPriority from '../../lib/proyectos/priority-rules';
import { createMockPrisma, type MockPrisma } from './helpers.js';

const d = (iso: string) => new Date(`${iso}T00:00:00Z`);

describe('parity with the front rules', () => {
  it('progress weighted by duration', () => {
    const cases = [
      [],
      [{ startDate: '2026-12-01', endDate: '2026-12-10', status: 'en_curso', progress: 50, isMilestone: false }],
      [
        { startDate: '2026-12-01', endDate: '2026-12-10', status: 'en_curso', progress: 50, isMilestone: false },
        { startDate: '2026-12-11', endDate: '2026-12-11', status: 'hecha', progress: null, isMilestone: true },
        { startDate: '2026-12-12', endDate: '2027-01-30', status: 'bloqueada', progress: 10, isMilestone: false },
      ],
    ];
    for (const c of cases) expect(computeProgress(c)).toBe(front.computeScheduleProgress(c));
  });

  it('health on a grid of statuses, days and progress values', () => {
    const statuses: ProjectStatus[] = ['planned', 'in_progress', 'on_hold', 'finished', 'cancelled'];
    for (const status of statuses)
      for (const today of ['2026-11-30', '2026-12-04', '2026-12-06', '2026-12-08', '2026-12-10', '2026-12-11'])
        for (const progress of [0, 29, 30, 59, 60, 100])
          expect(computeHealth(status, '2026-12-01', '2026-12-10', progress, today)).toBe(
            front.computeHealth({ status, startDate: '2026-12-01', plannedEndDate: '2026-12-10', progress }, today)
          );
  });
});

describe('priority parity with the front', () => {
  it('same values and labels (lower case in the MCP)', () => {
    for (const p of frontPriority.PROJECT_PRIORITIES) {
      expect(priorityOf(p)).toBe(p);
      expect(priorityLabelOf(p)).toBe(frontPriority.PROJECT_PRIORITY_LABELS[p].toLowerCase());
    }
    expect(priorityOf('urgent')).toBeNull();
    expect(priorityOf(null)).toBeNull();
    expect(priorityLabelOf(null)).toBe(frontPriority.NO_PRIORITY_LABEL.toLowerCase());
  });
});

describe('schedulesOf', () => {
  let mock: MockPrisma;
  beforeEach(() => {
    mock = createMockPrisma();
    setPrisma(mock as unknown as PrismaClient);
  });

  it('builds dates, status, progress and health per project', async () => {
    mock.rawResolvers = [
      (q) =>
        q.text.includes('FROM chat_project p')
          ? [{ id_project: 7, created_at: d('2026-11-01'), start_date: d('2026-11-01'), planned_end_date: d('2026-11-30'), actual_end_date: null, status: 'in_progress', progress_override: null, dates_suggested: 0 }]
          : undefined,
      (q) =>
        q.text.includes('FROM chat_project_task t')
          ? [{ id_project: 7, start_date: d('2026-11-01'), end_date: d('2026-11-10'), status: 'hecha', progress: null, is_milestone: 0 }]
          : undefined,
    ];
    const out = await schedulesOf([7], '2026-12-10');
    expect(out.get(7)).toEqual({
      start_date: '2026-11-01',
      planned_end_date: '2026-11-30',
      actual_end_date: null,
      status: 'in_progress',
      status_label: 'en curso',
      progress: 100,
      computed_progress: 100,
      manual_progress: null,
      health: 'delayed',
      health_label: 'atrasado',
      dates_suggested: false,
      priority: null,
      priority_label: 'sin prioridad',
    });
  });

  it('includes the priority (read only) from its own query', async () => {
    mock.rawResolvers = [
      (q) => (q.text.includes('p.priority FROM chat_project p') ? [{ id_project: 7, priority: 'critical' }] : undefined),
      (q) =>
        q.text.includes('FROM chat_project p')
          ? [{ id_project: 7, created_at: d('2026-11-01'), start_date: d('2026-11-01'), planned_end_date: d('2027-01-30'), actual_end_date: null, status: 'in_progress', progress_override: 10, dates_suggested: 0 }]
          : undefined,
      (q) => (q.text.includes('FROM chat_project_task t') ? [] : undefined),
    ];
    const s = (await schedulesOf([7], '2026-12-10')).get(7);
    expect(s?.priority).toBe('critical');
    expect(s?.priority_label).toBe('crítica');
  });

  it('without the priority column: the schedule still answers, with priority null', async () => {
    mock.rawResolvers = [
      (q) => {
        if (q.text.includes('p.priority FROM chat_project p')) throw new Error("Invalid column name 'priority'.");
        return undefined;
      },
      (q) =>
        q.text.includes('FROM chat_project p')
          ? [{ id_project: 7, created_at: d('2026-11-01'), start_date: d('2026-11-01'), planned_end_date: d('2027-01-30'), actual_end_date: null, status: 'in_progress', progress_override: null, dates_suggested: 0 }]
          : undefined,
      (q) => (q.text.includes('FROM chat_project_task t') ? [] : undefined),
    ];
    const s = (await schedulesOf([7], '2026-12-10')).get(7);
    expect(s?.status).toBe('in_progress');
    expect(s?.priority).toBeNull();
  });

  it('without the schedule columns (old database): empty map, the tools keep working', async () => {
    mock.rawResolvers = [
      (q) => {
        if (q.text.includes('FROM chat_project p')) throw new Error("Invalid column name 'start_date'.");
        return undefined;
      },
    ];
    expect((await schedulesOf([7], '2026-12-10')).size).toBe(0);
  });
});
