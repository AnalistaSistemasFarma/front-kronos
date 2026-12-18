/**
 * Project schedule (2026-12-10) for kronos-mcp: dates, status, progress and health of the projects,
 * read-only. Replicates the rules of lib/proyectos/schedule-rules.ts (the MCP is a separate package):
 *   - progress = tasks weighted by duration ("hecha" = 100 %, else its progress), manual value wins,
 *     finished = 100;
 *   - health = closed (finished/cancelled) | delayed (today > planned end) | at_risk (>= 80 % of the
 *     time with < 60 % progress, or >= 50 % of the time and more than 30 points behind) | on_track.
 *
 * PRIORITY (2026-12-11): `priority` = critical | high | medium | low | null (null = "sin prioridad"),
 * read in its own query so a database without the 2026-12-11-project-priority script still answers
 * the schedule (with priority null). Read only: it is changed in SynerLink, never from the MCP.
 *
 * BACKWARD COMPATIBLE: where the schedule columns do not exist yet (database without the
 * 2026-12-10-project-schedule script) the query fails and every project answers `null`; the tools
 * keep their old fields.
 */
import { Prisma, queryReadOnly } from '../db.js';
import { fechaDeDb } from './nucleo.js';

export type ProjectStatus = 'planned' | 'in_progress' | 'on_hold' | 'finished' | 'cancelled';
export type ProjectHealth = 'on_track' | 'at_risk' | 'delayed' | 'closed';

const STATUS_LABELS: Record<ProjectStatus, string> = {
  planned: 'planeado',
  in_progress: 'en curso',
  on_hold: 'en pausa',
  finished: 'finalizado',
  cancelled: 'cancelado',
};
const HEALTH_LABELS: Record<ProjectHealth, string> = { on_track: 'al día', at_risk: 'en riesgo', delayed: 'atrasado', closed: 'cerrado' };

export type ProjectPriority = 'critical' | 'high' | 'medium' | 'low';
const PRIORITY_LABELS: Record<ProjectPriority, string> = { critical: 'crítica', high: 'alta', medium: 'media', low: 'baja' };
export const NO_PRIORITY_LABEL = 'sin prioridad';

export function priorityOf(v: unknown): ProjectPriority | null {
  return v === 'critical' || v === 'high' || v === 'medium' || v === 'low' ? v : null;
}

export function priorityLabelOf(p: ProjectPriority | null): string {
  return p ? PRIORITY_LABELS[p] : NO_PRIORITY_LABEL;
}

export interface ScheduleTaskRow {
  startDate: string;
  endDate: string;
  status: string;
  progress: number | null;
  isMilestone: boolean;
}

function days(a: string, b: string): number {
  return Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);
}

export function computeProgress(tasks: readonly ScheduleTaskRow[]): number | null {
  if (tasks.length === 0) return null;
  let total = 0;
  let done = 0;
  for (const t of tasks) {
    const w = t.isMilestone || !t.startDate || !t.endDate ? 1 : Math.max(1, days(t.startDate, t.endDate) + 1);
    const c = t.status === 'hecha' ? 100 : Math.min(100, Math.max(0, t.progress ?? 0));
    total += w;
    done += (w * c) / 100;
  }
  return Math.round((done / total) * 100);
}

export function computeHealth(status: ProjectStatus, startDate: string, plannedEndDate: string, progress: number, today: string): ProjectHealth {
  if (status === 'finished' || status === 'cancelled') return 'closed';
  if (today > plannedEndDate) return 'delayed';
  const total = days(startDate, plannedEndDate) + 1;
  const elapsed = total <= 0 ? 1 : Math.max(0, (days(startDate, today) + 1) / total);
  if (elapsed >= 0.8 && progress < 60) return 'at_risk';
  if (elapsed >= 0.5 && progress + 30 < elapsed * 100) return 'at_risk';
  return 'on_track';
}

/** Output keys in English (new fields; the existing tool fields keep their names). Labels in Spanish. */
export interface ScheduleMcp {
  start_date: string;
  planned_end_date: string;
  actual_end_date: string | null;
  status: ProjectStatus;
  status_label: string;
  progress: number;
  computed_progress: number | null;
  manual_progress: number | null;
  health: ProjectHealth;
  health_label: string;
  dates_suggested: boolean;
  /** Project priority (2026-12-11); null = sin prioridad. */
  priority: ProjectPriority | null;
  priority_label: string;
}

/** Priority of each project; an empty map when the column is not there yet (old database). */
export async function prioritiesOf(idProjects: readonly number[]): Promise<Map<number, ProjectPriority | null>> {
  const out = new Map<number, ProjectPriority | null>();
  if (idProjects.length === 0) return out;
  try {
    const rows = await queryReadOnly<{ id_project: number; priority: string | null }>(Prisma.sql`
      SELECT p.id_project, p.priority FROM chat_project p WHERE p.id_project IN (${Prisma.join([...idProjects])})
    `);
    for (const r of rows) out.set(Number(r.id_project), priorityOf(r.priority));
  } catch {
    /* Column missing: every project reads "sin prioridad". */
  }
  return out;
}

/** Schedule of each project, or an empty map when the columns are not there (old database). */
export async function schedulesOf(idProjects: readonly number[], today: string): Promise<Map<number, ScheduleMcp>> {
  const out = new Map<number, ScheduleMcp>();
  if (idProjects.length === 0) return out;
  let rows: {
    id_project: number;
    created_at: Date;
    start_date: Date | null;
    planned_end_date: Date | null;
    actual_end_date: Date | null;
    status: string;
    progress_override: number | null;
    dates_suggested: boolean | number;
  }[];
  try {
    rows = await queryReadOnly(Prisma.sql`
      SELECT p.id_project, p.created_at, p.start_date, p.planned_end_date, p.actual_end_date, p.status, p.progress_override, p.dates_suggested
      FROM chat_project p WHERE p.id_project IN (${Prisma.join([...idProjects])})
    `);
  } catch {
    return out;
  }
  const tasks = await queryReadOnly<{ id_project: number; start_date: Date; end_date: Date; status: string; progress: number | null; is_milestone: boolean | number }>(Prisma.sql`
    SELECT t.id_project, t.start_date, t.end_date, t.status, t.progress, t.is_milestone
    FROM chat_project_task t WHERE t.id_project IN (${Prisma.join([...idProjects])})
  `);
  const priorities = await prioritiesOf(idProjects);
  const byProject = new Map<number, ScheduleTaskRow[]>();
  for (const t of tasks) {
    const id = Number(t.id_project);
    byProject.set(id, [
      ...(byProject.get(id) ?? []),
      { startDate: fechaDeDb(t.start_date) ?? '', endDate: fechaDeDb(t.end_date) ?? '', status: t.status, progress: t.progress, isMilestone: Boolean(t.is_milestone) },
    ]);
  }
  for (const r of rows) {
    const id = Number(r.id_project);
    const list = byProject.get(id) ?? [];
    const created = fechaDeDb(r.created_at) ?? today;
    let start = fechaDeDb(r.start_date);
    let plannedEnd = fechaDeDb(r.planned_end_date);
    let suggested = Boolean(r.dates_suggested);
    if (!start || !plannedEnd) {
      // Same suggestion as the backfill: created day; latest task end or +30 days.
      const maxEnd = list.reduce<string | null>((m, t) => (t.endDate && (!m || t.endDate > m) ? t.endDate : m), null);
      start = start ?? created;
      const fallback = new Date(Date.parse(`${start}T00:00:00Z`) + 30 * 86_400_000).toISOString().slice(0, 10);
      plannedEnd = plannedEnd ?? (maxEnd && maxEnd >= start ? maxEnd : fallback);
      suggested = true;
    }
    const status = (['planned', 'in_progress', 'on_hold', 'finished', 'cancelled'] as const).includes(r.status as ProjectStatus) ? (r.status as ProjectStatus) : 'in_progress';
    const computed = computeProgress(list);
    const manual = r.progress_override === null ? null : Number(r.progress_override);
    const progress = status === 'finished' ? 100 : manual ?? computed ?? 0;
    const health = computeHealth(status, start, plannedEnd, progress, today);
    out.set(id, {
      start_date: start,
      planned_end_date: plannedEnd,
      actual_end_date: fechaDeDb(r.actual_end_date),
      status,
      status_label: STATUS_LABELS[status],
      progress,
      computed_progress: computed,
      manual_progress: manual,
      health,
      health_label: HEALTH_LABELS[health],
      dates_suggested: suggested,
      priority: priorities.get(id) ?? null,
      priority_label: priorityLabelOf(priorities.get(id) ?? null),
    });
  }
  return out;
}
