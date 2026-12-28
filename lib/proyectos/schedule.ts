/**
 * Project schedule (2026-12-10) — data layer: reads the schedule columns of chat_project and the
 * tasks of the projects, and builds ProjectScheduleDto with the pure rules of schedule-rules.ts.
 * One task query for the whole list (no N+1).
 */
import { prisma } from '../prisma';
import { fechaDeDb, hoyBogota } from './cronograma-rules';
import {
  computeHealth,
  computeScheduleProgress,
  effectiveProgress,
  statusFromDb,
  suggestScheduleDefaults,
  type ProjectScheduleValues,
  type ScheduleTask,
} from './schedule-rules';
import { priorityFromDb, type ProjectPriority } from './priority-rules';
import type { ProjectScheduleDto } from './tipos';

/** Schedule columns of chat_project (Prisma select). */
export const scheduleSelect = {
  created_at: true,
  start_date: true,
  planned_end_date: true,
  actual_end_date: true,
  status: true,
  progress_override: true,
  dates_suggested: true,
  // Project priority (2026-12-11): prisma/manual/2026-12-11-project-priority-*.sql.
  priority: true,
} as const;

export interface ScheduleRow {
  created_at: Date;
  start_date: Date | null;
  planned_end_date: Date | null;
  actual_end_date: Date | null;
  status: string;
  progress_override: number | null;
  dates_suggested: boolean;
  /** 'critical' | 'high' | 'medium' | 'low' or NULL (2026-12-11). Optional: callers built before it. */
  priority?: string | null;
}

/** Tasks of the projects, grouped by project (only the fields the progress needs). */
export async function scheduleTasksByProject(idProjects: readonly number[]): Promise<Map<number, ScheduleTask[]>> {
  const out = new Map<number, ScheduleTask[]>();
  if (idProjects.length === 0) return out;
  const rows = await prisma.chatProjectTask.findMany({
    where: { id_project: { in: [...idProjects] } },
    select: { id_project: true, start_date: true, end_date: true, status: true, progress: true, is_milestone: true },
  });
  for (const t of rows) {
    const list = out.get(t.id_project) ?? [];
    list.push({
      startDate: fechaDeDb(t.start_date) ?? '',
      endDate: fechaDeDb(t.end_date) ?? '',
      status: t.status,
      progress: t.progress,
      isMilestone: t.is_milestone,
    });
    out.set(t.id_project, list);
  }
  return out;
}

/** Stored values, with the suggested dates when the row has none yet (before the backfill). */
export function scheduleValuesOf(row: ScheduleRow, tasks: readonly ScheduleTask[]): { values: ProjectScheduleValues; suggested: boolean } {
  const start = fechaDeDb(row.start_date);
  const plannedEnd = fechaDeDb(row.planned_end_date);
  let suggested = row.dates_suggested;
  let startDate = start;
  let plannedEndDate = plannedEnd;
  if (!startDate || !plannedEndDate) {
    const s = suggestScheduleDefaults(fechaDeDb(row.created_at) ?? hoyBogota(), tasks.map((t) => t.endDate));
    startDate = startDate ?? s.startDate;
    plannedEndDate = plannedEndDate && plannedEndDate >= startDate ? plannedEndDate : s.plannedEndDate;
    suggested = true;
  }
  return {
    values: {
      startDate,
      plannedEndDate,
      actualEndDate: fechaDeDb(row.actual_end_date),
      status: statusFromDb(row.status),
      progressOverride: row.progress_override,
    },
    suggested,
  };
}

export function scheduleDtoOf(row: ScheduleRow, tasks: readonly ScheduleTask[], today: string = hoyBogota()): ProjectScheduleDto {
  const { values, suggested } = scheduleValuesOf(row, tasks);
  const computedProgress = computeScheduleProgress(tasks);
  const progress = effectiveProgress({ status: values.status, progressOverride: values.progressOverride, computedProgress });
  return {
    ...values,
    progress,
    computedProgress,
    health: computeHealth({ status: values.status, startDate: values.startDate, plannedEndDate: values.plannedEndDate, progress }, today),
    datesSuggested: suggested,
    plannedEndMissing: !row.planned_end_date,
    today,
    priority: priorityFromDb(row.priority),
  };
}

/**
 * Saves a validated schedule; the dates stop being "suggested". `priority` (2026-12-11) is written
 * only when it is given (undefined = unchanged). The change is audited like every schedule change:
 * schedule_updated_by / schedule_updated_at.
 */
export async function saveProjectSchedule(idProject: number, values: ProjectScheduleValues, userId: string, priority?: ProjectPriority | null): Promise<void> {
  const day = (iso: string | null) => (iso ? new Date(`${iso}T00:00:00Z`) : null);
  await prisma.chatProject.update({
    where: { id_project: idProject },
    data: {
      start_date: day(values.startDate),
      planned_end_date: day(values.plannedEndDate),
      actual_end_date: day(values.actualEndDate),
      status: values.status,
      progress_override: values.progressOverride,
      dates_suggested: false,
      ...(priority !== undefined ? { priority } : {}),
      schedule_updated_by: userId.slice(0, 320),
      schedule_updated_at: new Date(),
    },
  });
}

/**
 * Saves ONLY the priority (the inline menu of the portfolio, 2026-12-11). Suggested dates stay
 * suggested: changing the priority does not confirm them. Same audit columns as the schedule.
 */
export async function saveProjectPriority(idProject: number, priority: ProjectPriority | null, userId: string): Promise<void> {
  await prisma.chatProject.update({
    where: { id_project: idProject },
    data: { priority, schedule_updated_by: userId.slice(0, 320), schedule_updated_at: new Date() },
  });
}

/** Prisma data for a NEW project (POST /api/proyectos). */
export function scheduleCreateData(values: ProjectScheduleValues, userId: string) {
  return {
    start_date: new Date(`${values.startDate}T00:00:00Z`),
    planned_end_date: new Date(`${values.plannedEndDate}T00:00:00Z`),
    actual_end_date: values.actualEndDate ? new Date(`${values.actualEndDate}T00:00:00Z`) : null,
    status: values.status,
    progress_override: values.progressOverride,
    dates_suggested: false,
    schedule_updated_by: userId.slice(0, 320),
    schedule_updated_at: new Date(),
  };
}
