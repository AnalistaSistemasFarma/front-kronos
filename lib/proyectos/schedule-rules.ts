/**
 * Project schedule (2026-12-10, request from Nicolás Rivera, SynerLink conv 1 msg 50082) — PURE rules
 * (no database): project status, dates validation, progress computed from the schedule tasks,
 * health indicator, portfolio KPIs and filters, and the dates suggested for existing projects.
 * Used by the server (lib/proyectos/schedule.ts), the UI (components/proyectos/portfolio/**) and
 * replicated by kronos-mcp (mcp/src/proyectos/schedule.ts).
 *
 * DATES: calendar days (YYYY-MM-DD, no time), Bogotá time zone, same helpers as the task schedule.
 *
 * -------------------------------------------------------------------------
 * PROGRESS (documented decision)
 * -------------------------------------------------------------------------
 *   - Each task counts 100 % when its status is "hecha"; otherwise its own progress (0 when empty).
 *   - Weighted by DURATION (calendar days, start and end included; a milestone weighs 1 day), so a
 *     three-month task moves the project more than a one-day task. `weighting: 'count'` gives every
 *     task the same weight.
 *   - A project without tasks has no computed progress (null).
 *   - The owner can set a manual value (progress_override) that replaces the computed one.
 *   - A finished project is always 100 %.
 *
 * -------------------------------------------------------------------------
 * HEALTH (documented decision; thresholds are constants below)
 * -------------------------------------------------------------------------
 *   - finished / cancelled            -> closed (no health; the bar shows the status color).
 *   - open and today > planned end    -> delayed.
 *   - open and at least 80 % of the planned time elapsed with less than 60 % progress -> at_risk.
 *   - open and at least 50 % of the time elapsed with progress more than 30 points behind
 *     the elapsed time                -> at_risk.
 *   - otherwise                       -> on_track.
 *   "Open" = planned, in_progress or on_hold (a paused project keeps its clock running: a pause does
 *   not move the planned end by itself; the owner edits the date when the plan changes).
 */
import { diasEntre, esFechaIso, sumarDias, type Validacion } from './cronograma-rules';
import { matchesPriorityFilter, type PriorityFilterValue, type ProjectPriority } from './priority-rules';

export const PROJECT_STATUSES = ['planned', 'in_progress', 'on_hold', 'finished', 'cancelled'] as const;
export type ProjectStatus = (typeof PROJECT_STATUSES)[number];

export const PROJECT_STATUS_LABELS: Record<ProjectStatus, string> = {
  planned: 'Planeado',
  in_progress: 'En curso',
  on_hold: 'En pausa',
  finished: 'Finalizado',
  cancelled: 'Cancelado',
};

/** Mantine color per status (light and dark come from the theme). */
export const PROJECT_STATUS_COLOR: Record<ProjectStatus, string> = {
  planned: 'gray',
  in_progress: 'blue',
  on_hold: 'yellow',
  finished: 'green',
  cancelled: 'dark',
};

export type ProjectHealth = 'on_track' | 'at_risk' | 'delayed' | 'closed';

export const PROJECT_HEALTH_LABELS: Record<ProjectHealth, string> = {
  on_track: 'Al día',
  at_risk: 'En riesgo',
  delayed: 'Atrasado',
  closed: 'Cerrado',
};

export const PROJECT_HEALTH_COLOR: Record<ProjectHealth, string> = {
  on_track: 'teal',
  at_risk: 'orange',
  delayed: 'red',
  closed: 'gray',
};

/** Thresholds of the health indicator (see the header). */
export const AT_RISK_ELAPSED = 0.8;
export const AT_RISK_MAX_PROGRESS = 60;
export const BEHIND_ELAPSED = 0.5;
export const BEHIND_POINTS = 30;

/** Planned length suggested for an existing project without tasks. */
export const DEFAULT_PLANNED_DAYS = 30;
/** A project does not last more than five years (avoids absurd bars from a typo). */
export const MAX_PROJECT_SPAN_DAYS = 5 * 366;

export function isProjectStatus(v: unknown): v is ProjectStatus {
  return typeof v === 'string' && (PROJECT_STATUSES as readonly string[]).includes(v);
}

/** Closed statuses: the project no longer runs (single source; the owner cap and the health use it). */
export const CLOSED_PROJECT_STATUSES = ['finished', 'cancelled'] as const satisfies readonly ProjectStatus[];

export function isClosedStatus(s: ProjectStatus): boolean {
  return (CLOSED_PROJECT_STATUSES as readonly string[]).includes(s);
}

/** Database value to status; anything unknown reads as in_progress (the column default). */
export function statusFromDb(v: string | null | undefined): ProjectStatus {
  return isProjectStatus(v) ? v : 'in_progress';
}

/** Open = not finished and not cancelled. A NULL or unknown database value (legacy rows) counts as open. */
export function isOpenProjectStatus(v: string | null | undefined): boolean {
  return !isClosedStatus(statusFromDb(v));
}

/* ───────────────────────────── Progress ───────────────────────────── */

export interface ScheduleTask {
  startDate: string;
  endDate: string;
  status: string;
  progress: number | null;
  isMilestone: boolean;
}

export type ProgressWeighting = 'duration' | 'count';

function clampPercent(n: number): number {
  if (!Number.isFinite(n)) return 0;
  return Math.min(100, Math.max(0, n));
}

/** Completion of one task, 0-100. */
export function taskCompletion(t: Pick<ScheduleTask, 'status' | 'progress'>): number {
  if (t.status === 'hecha') return 100;
  return clampPercent(t.progress ?? 0);
}

/** Weight of one task: its calendar days (a milestone or a bad range weighs 1). */
export function taskWeight(t: Pick<ScheduleTask, 'startDate' | 'endDate' | 'isMilestone'>, weighting: ProgressWeighting = 'duration'): number {
  if (weighting === 'count' || t.isMilestone) return 1;
  if (!esFechaIso(t.startDate) || !esFechaIso(t.endDate)) return 1;
  return Math.max(1, diasEntre(t.startDate, t.endDate) + 1);
}

/** Project progress computed from its tasks (integer 0-100), or null without tasks. */
export function computeScheduleProgress(tasks: readonly ScheduleTask[], weighting: ProgressWeighting = 'duration'): number | null {
  if (tasks.length === 0) return null;
  let total = 0;
  let done = 0;
  for (const t of tasks) {
    const w = taskWeight(t, weighting);
    total += w;
    done += (w * taskCompletion(t)) / 100;
  }
  return total === 0 ? null : Math.round((done / total) * 100);
}

/** Progress shown for the project: finished = 100; else the manual value, else the computed one, else 0. */
export function effectiveProgress(p: { status: ProjectStatus; progressOverride: number | null; computedProgress: number | null }): number {
  if (p.status === 'finished') return 100;
  if (p.progressOverride !== null && p.progressOverride !== undefined) return Math.round(clampPercent(p.progressOverride));
  return p.computedProgress ?? 0;
}

/* ───────────────────────────── Health ───────────────────────────── */

/** Share of the planned time elapsed at the end of `today` (0 before the start, can pass 1). */
export function elapsedFraction(startDate: string, plannedEndDate: string, today: string): number {
  const total = diasEntre(startDate, plannedEndDate) + 1;
  if (total <= 0) return today >= startDate ? 1 : 0;
  const elapsed = diasEntre(startDate, today) + 1;
  return Math.max(0, elapsed / total);
}

export function computeHealth(
  p: { status: ProjectStatus; startDate: string | null; plannedEndDate: string | null; progress: number },
  today: string
): ProjectHealth {
  if (isClosedStatus(p.status)) return 'closed';
  if (!p.startDate || !p.plannedEndDate) return 'on_track';
  if (today > p.plannedEndDate) return 'delayed';
  const elapsed = elapsedFraction(p.startDate, p.plannedEndDate, today);
  if (elapsed >= AT_RISK_ELAPSED && p.progress < AT_RISK_MAX_PROGRESS) return 'at_risk';
  if (elapsed >= BEHIND_ELAPSED && p.progress + BEHIND_POINTS < elapsed * 100) return 'at_risk';
  return 'on_track';
}

/* ───────────────────────────── Validation ───────────────────────────── */

export interface ProjectScheduleValues {
  startDate: string;
  plannedEndDate: string;
  actualEndDate: string | null;
  status: ProjectStatus;
  progressOverride: number | null;
}

const SCHEDULE_FIELDS = ['startDate', 'plannedEndDate', 'actualEndDate', 'status', 'progressOverride'] as const;

/** Whether a PATCH body changes any schedule field (dates, status, progress). Priority alone does not. */
export function hasScheduleFields(raw: unknown): boolean {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return false;
  const r = raw as Record<string, unknown>;
  return SCHEDULE_FIELDS.some((c) => r[c] !== undefined);
}

/** Status of a new project when none is chosen: planned if it starts in the future. */
export function initialStatus(startDate: string, today: string): ProjectStatus {
  return startDate > today ? 'planned' : 'in_progress';
}

/**
 * Validates the schedule of a NEW project (`base` = null: start and planned end required) or a change
 * on an existing one (`base` = its current values; only the fields present change). Returns the
 * COMPLETE schedule already merged.
 *   - planned end >= start; at most five years.
 *   - finished / cancelled need a real end: when missing it is today (or the one it already had).
 *   - an open status clears the real end.
 *   - the real end is not before the start nor in the future.
 *   - progressOverride: null (computed) or an integer 0-100.
 */
export function normalizeProjectSchedule(raw: unknown, base: ProjectScheduleValues | null, today: string): Validacion<ProjectScheduleValues> {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return { ok: false, error: 'Datos del cronograma del proyecto inválidos.' };
  const r = raw as Record<string, unknown>;
  if (base && !SCHEDULE_FIELDS.some((c) => r[c] !== undefined)) return { ok: false, error: 'No hay nada que cambiar.' };

  if (!base) {
    if (!esFechaIso(r.startDate)) return { ok: false, error: 'La fecha de inicio del proyecto es obligatoria (AAAA-MM-DD).' };
    if (!esFechaIso(r.plannedEndDate)) return { ok: false, error: 'La fecha de fin planeada del proyecto es obligatoria (AAAA-MM-DD).' };
  }
  const v: ProjectScheduleValues = base
    ? { ...base }
    : { startDate: r.startDate as string, plannedEndDate: r.plannedEndDate as string, actualEndDate: null, status: 'in_progress', progressOverride: null };

  if (base && r.startDate !== undefined) {
    if (!esFechaIso(r.startDate)) return { ok: false, error: 'La fecha de inicio no es válida (AAAA-MM-DD).' };
    v.startDate = r.startDate;
  }
  if (base && r.plannedEndDate !== undefined) {
    if (!esFechaIso(r.plannedEndDate)) return { ok: false, error: 'La fecha de fin planeada no es válida (AAAA-MM-DD).' };
    v.plannedEndDate = r.plannedEndDate;
  }
  if (r.status !== undefined && r.status !== null && r.status !== '') {
    if (!isProjectStatus(r.status)) return { ok: false, error: 'El estado debe ser planeado, en curso, en pausa, finalizado o cancelado.' };
    v.status = r.status;
  } else if (!base) {
    v.status = initialStatus(v.startDate, today);
  }
  if (r.actualEndDate !== undefined) {
    if (r.actualEndDate === null || r.actualEndDate === '') v.actualEndDate = null;
    else if (!esFechaIso(r.actualEndDate)) return { ok: false, error: 'La fecha real de cierre no es válida (AAAA-MM-DD).' };
    else v.actualEndDate = r.actualEndDate;
  }
  if (r.progressOverride !== undefined) {
    if (r.progressOverride === null || r.progressOverride === '') v.progressOverride = null;
    else if (typeof r.progressOverride !== 'number' || !Number.isInteger(r.progressOverride) || r.progressOverride < 0 || r.progressOverride > 100) {
      return { ok: false, error: 'El avance manual debe ser un número entero entre 0 y 100.' };
    } else v.progressOverride = r.progressOverride;
  }

  if (v.plannedEndDate < v.startDate) return { ok: false, error: 'La fecha de fin planeada no puede ser anterior a la de inicio.' };
  if (diasEntre(v.startDate, v.plannedEndDate) > MAX_PROJECT_SPAN_DAYS) return { ok: false, error: 'Un proyecto no puede durar más de cinco años.' };

  if (isClosedStatus(v.status)) {
    if (!v.actualEndDate) v.actualEndDate = today < v.startDate ? v.startDate : today;
  } else {
    v.actualEndDate = null;
  }
  if (v.actualEndDate) {
    if (v.actualEndDate < v.startDate) return { ok: false, error: 'La fecha real de cierre no puede ser anterior a la de inicio.' };
    if (v.actualEndDate > today && v.actualEndDate > v.startDate) return { ok: false, error: 'La fecha real de cierre no puede ser futura.' };
  }
  return { ok: true, value: v };
}

/** Fields that changed: { field: [before, after] }. */
export function scheduleChanges(before: ProjectScheduleValues, after: ProjectScheduleValues): Record<string, [unknown, unknown]> {
  const out: Record<string, [unknown, unknown]> = {};
  for (const c of SCHEDULE_FIELDS) if (before[c] !== after[c]) out[c] = [before[c], after[c]];
  return out;
}

/* ───────────────────────────── Existing projects ───────────────────────────── */

/**
 * Dates suggested for an existing project (the backfill SQL applies the SAME rule):
 *   start        = the day it was created;
 *   planned end  = the latest end of its tasks when it is on or after the start; otherwise start + 30 days.
 */
export function suggestScheduleDefaults(createdDate: string, taskEndDates: readonly string[]): { startDate: string; plannedEndDate: string } {
  let maxEnd: string | null = null;
  for (const e of taskEndDates) if (esFechaIso(e) && (maxEnd === null || e > maxEnd)) maxEnd = e;
  const plannedEndDate = maxEnd !== null && maxEnd >= createdDate ? maxEnd : sumarDias(createdDate, DEFAULT_PLANNED_DAYS);
  return { startDate: createdDate, plannedEndDate };
}

/* ───────────────────────────── Portfolio ───────────────────────────── */

/**
 * Member roles that make a person a project RESPONSIBLE (avatars and "Responsable" filter of the
 * portfolio, 2026-12-10). Projects have owner / editor / reader and no leader role yet, so today it
 * is the owner. A future leader role only needs to be added here.
 */
export const PROJECT_RESPONSIBLE_ROLES: readonly string[] = ['owner'];

export interface PortfolioItem {
  status: ProjectStatus;
  health: ProjectHealth;
  startDate: string | null;
  plannedEndDate: string | null;
  actualEndDate: string | null;
  companyId: number;
  /** Responsible people (owner first). */
  responsibleIds: readonly string[];
  /** Project priority (2026-12-11); null = "Sin prioridad". Optional for older callers. */
  priority?: ProjectPriority | null;
}

export interface PortfolioKpis {
  inProgress: number;
  delayed: number;
  atRisk: number;
  /** Every finished project of the list (2026-12-11: the card used to count only this month's). */
  finished: number;
  /** Finished projects whose real end falls in the current month (the card's subtitle). */
  finishedThisMonth: number;
}

export function portfolioKpis(items: readonly PortfolioItem[], today: string): PortfolioKpis {
  const month = today.slice(0, 7);
  const k: PortfolioKpis = { inProgress: 0, delayed: 0, atRisk: 0, finished: 0, finishedThisMonth: 0 };
  for (const i of items) {
    if (i.status === 'in_progress') k.inProgress++;
    if (i.health === 'delayed') k.delayed++;
    if (i.health === 'at_risk') k.atRisk++;
    if (i.status === 'finished') k.finished++;
    if (i.status === 'finished' && i.actualEndDate?.slice(0, 7) === month) k.finishedThisMonth++;
  }
  return k;
}

export interface PortfolioFilter {
  statuses: readonly ProjectStatus[];
  /** Health filter, used by the KPI cards ("show me the delayed ones"). Empty = any. */
  healths?: readonly ProjectHealth[];
  companyId: number | null;
  /** Responsible filter (multi-select): keeps a project when ANY selected person is one of its responsibles. Empty = any. */
  responsibleIds: readonly string[];
  /** Date range: the project's span (start -> real or planned end) must overlap it. */
  from: string | null;
  to: string | null;
  /** Priority filter (2026-12-11), multi-select; 'none' = without priority. Empty = any. */
  priorities?: readonly PriorityFilterValue[];
}

export const EMPTY_PORTFOLIO_FILTER: PortfolioFilter = { statuses: [], healths: [], companyId: null, responsibleIds: [], from: null, to: null, priorities: [] };

export function matchesPortfolioFilter(i: PortfolioItem, f: PortfolioFilter): boolean {
  if (f.statuses.length > 0 && !f.statuses.includes(i.status)) return false;
  if (f.healths && f.healths.length > 0 && !f.healths.includes(i.health)) return false;
  if (f.companyId !== null && i.companyId !== f.companyId) return false;
  if (f.responsibleIds.length > 0 && !f.responsibleIds.some((id) => i.responsibleIds.includes(id))) return false;
  if (!matchesPriorityFilter(i.priority ?? null, f.priorities)) return false;
  if (f.from || f.to) {
    if (!i.startDate) return false;
    const end = i.actualEndDate ?? i.plannedEndDate ?? i.startDate;
    if (f.from && end < f.from) return false;
    if (f.to && i.startDate > f.to) return false;
  }
  return true;
}
