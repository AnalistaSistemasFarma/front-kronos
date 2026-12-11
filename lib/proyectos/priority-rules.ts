/**
 * Project priority (2026-12-11, request from Nicolás Rivera, SynerLink prod conv 1 msg 51744:
 * "Quiero poder establecer prioridades y que aparezcan los proyectos por orden de prioridad").
 *
 * PURE rules (no database), shared by the server, the UI and the export:
 *   - the four values stored in dbo.chat_project.priority ('critical' | 'high' | 'medium' | 'low');
 *     NULL means "Sin prioridad" (CHECK constraint in prisma/manual/2026-12-11-project-priority-*.sql);
 *   - labels and Mantine colors;
 *   - validation of the value a person sends (PATCH /api/proyectos/[id]/schedule);
 *   - the portfolio sort ("Ordenar por": priority, planned end, name, progress) and its comparator.
 * kronos-mcp replicates the labels (mcp/src/proyectos/schedule.ts).
 */
import type { Validacion } from './cronograma-rules';
import type { ProjectHealth } from './schedule-rules';

export const PROJECT_PRIORITIES = ['critical', 'high', 'medium', 'low'] as const;
export type ProjectPriority = (typeof PROJECT_PRIORITIES)[number];

/** Filter value for projects without a priority (the database keeps NULL). */
export const NO_PRIORITY = 'none' as const;
export type PriorityFilterValue = ProjectPriority | typeof NO_PRIORITY;
export const PRIORITY_FILTER_VALUES: readonly PriorityFilterValue[] = [...PROJECT_PRIORITIES, NO_PRIORITY];

export const PROJECT_PRIORITY_LABELS: Record<ProjectPriority, string> = {
  critical: 'Crítica',
  high: 'Alta',
  medium: 'Media',
  low: 'Baja',
};
export const NO_PRIORITY_LABEL = 'Sin prioridad';

/** Mantine color per priority (light and dark come from the theme). */
export const PROJECT_PRIORITY_COLOR: Record<ProjectPriority, string> = {
  critical: 'red',
  high: 'orange',
  medium: 'yellow',
  low: 'gray',
};

export function isProjectPriority(v: unknown): v is ProjectPriority {
  return typeof v === 'string' && (PROJECT_PRIORITIES as readonly string[]).includes(v);
}

/** Database value to priority; NULL or anything unknown reads as "no priority". */
export function priorityFromDb(v: string | null | undefined): ProjectPriority | null {
  return isProjectPriority(v) ? v : null;
}

export function priorityLabel(p: ProjectPriority | null | undefined): string {
  return p ? PROJECT_PRIORITY_LABELS[p] : NO_PRIORITY_LABEL;
}

export function priorityFilterLabel(v: PriorityFilterValue): string {
  return v === NO_PRIORITY ? NO_PRIORITY_LABEL : PROJECT_PRIORITY_LABELS[v];
}

/**
 * Validates the priority a person sends: one of the four values, or null / '' / 'none' to clear it.
 * Anything else is a 400 with a message in Spanish.
 */
export function normalizeProjectPriority(raw: unknown): Validacion<ProjectPriority | null> {
  if (raw === null || raw === '' || raw === NO_PRIORITY) return { ok: true, value: null };
  if (isProjectPriority(raw)) return { ok: true, value: raw };
  return { ok: false, error: 'La prioridad debe ser crítica, alta, media, baja o sin prioridad.' };
}

/** Does the project match the priority filter? Empty filter = any. */
export function matchesPriorityFilter(priority: ProjectPriority | null, filter: readonly PriorityFilterValue[] | undefined): boolean {
  if (!filter || filter.length === 0) return true;
  return filter.includes(priority ?? NO_PRIORITY);
}

/* ───────────────────────────── Sort ───────────────────────────── */

export const PORTFOLIO_SORTS = ['priority', 'end', 'name', 'progress'] as const;
export type PortfolioSort = (typeof PORTFOLIO_SORTS)[number];
export const DEFAULT_PORTFOLIO_SORT: PortfolioSort = 'priority';

export const PORTFOLIO_SORT_LABELS: Record<PortfolioSort, string> = {
  priority: 'Prioridad',
  end: 'Fecha de fin',
  name: 'Nombre',
  progress: 'Avance',
};

export function isPortfolioSort(v: unknown): v is PortfolioSort {
  return typeof v === 'string' && (PORTFOLIO_SORTS as readonly string[]).includes(v);
}

/** critical, high, medium, low, then no priority. */
export function priorityRank(p: ProjectPriority | null | undefined): number {
  return p ? PROJECT_PRIORITIES.indexOf(p) : PROJECT_PRIORITIES.length;
}

/** delayed, at risk, on track; closed projects (no health) go after the open ones. */
const HEALTH_RANK: Record<ProjectHealth, number> = { delayed: 0, at_risk: 1, on_track: 2, closed: 3 };
export function healthRank(h: ProjectHealth | null | undefined): number {
  return h ? HEALTH_RANK[h] : 4;
}

/** What the comparator needs from a project. A project without a schedule (old response) has nulls. */
export interface SortableProject {
  idProject: number;
  name: string;
  priority: ProjectPriority | null;
  health: ProjectHealth | null;
  plannedEndDate: string | null;
  progress: number | null;
}

function byName(a: SortableProject, b: SortableProject): number {
  return a.name.localeCompare(b.name, 'es', { sensitivity: 'base' }) || a.idProject - b.idProject;
}

/** Earlier planned end first; without a date, last. */
function byEnd(a: SortableProject, b: SortableProject): number {
  if (a.plannedEndDate === b.plannedEndDate) return 0;
  if (a.plannedEndDate === null) return 1;
  if (b.plannedEndDate === null) return -1;
  return a.plannedEndDate < b.plannedEndDate ? -1 : 1;
}

/**
 * Portfolio order (documented decision):
 *   - priority: priority (critical → none), then health (delayed, at risk, on track), then
 *     planned end (earlier first), then name;
 *   - end: planned end (earlier first), then priority, then name;
 *   - name: A-Z (Spanish collation, accents ignored);
 *   - progress: LESS progress first (what needs attention), then priority, then name.
 * Always ends with the id, so the order is stable and the same on the screen and in the export.
 */
export function comparePortfolio(a: SortableProject, b: SortableProject, sort: PortfolioSort = DEFAULT_PORTFOLIO_SORT): number {
  switch (sort) {
    case 'name':
      return byName(a, b);
    case 'end':
      return byEnd(a, b) || priorityRank(a.priority) - priorityRank(b.priority) || byName(a, b);
    case 'progress':
      return (a.progress ?? 101) - (b.progress ?? 101) || priorityRank(a.priority) - priorityRank(b.priority) || byName(a, b);
    case 'priority':
    default:
      return priorityRank(a.priority) - priorityRank(b.priority) || healthRank(a.health) - healthRank(b.health) || byEnd(a, b) || byName(a, b);
  }
}
