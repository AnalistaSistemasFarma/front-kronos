/**
 * Excel export of ONE project's schedule (2026-12-10, Nicolás Rivera, SynerLink prod conv 1 msg
 * 50739: "en la línea de tiempo de los proyectos… exportar a Excel también").
 *
 * Same rows as the project timeline (components/proyectos/cronograma/Gantt.tsx): the project itself,
 * its tasks (or one group per responsible when the screen groups them that way) and the linked
 * requests with their workflow activities. Dates come from lib/proyectos/cronograma-rules.ts, the
 * same rules the screen uses. Brand: the project's company theme, GSS by default
 * (lib/proyectos/portfolio-export.ts pickPortfolioBrand).
 *
 * The task model has no dependencies between tasks, so there is no dependencies column. Tasks do
 * not store a real end date either: "Fin real" is filled for requests and activities (resolved
 * date) and for the project (closing date).
 *
 * Pure module (no I/O): the route reads the data and the logo.
 */
import {
  diasEntre,
  ESTADO_VISUAL_LABELS,
  estadoVisualTarea,
  fechasDeActividad,
  fechasDeSolicitud,
  solicitudCerrada,
} from './cronograma-rules';
import { pickPortfolioBrand, type PortfolioExportBrand } from './portfolio-export';
import { isClosedStatus, PROJECT_STATUS_LABELS } from './schedule-rules';
import type { CronogramaDto, ProjectScheduleDto } from './tipos';

/** Visual status of a bar (same keys as the screen legend). */
export type VisualStatus = keyof typeof ESTADO_VISUAL_LABELS;

export type ScheduleRowKind = 'project' | 'task' | 'milestone' | 'request' | 'activity';

export const SCHEDULE_KIND_LABELS: Record<ScheduleRowKind, string> = {
  project: 'Proyecto',
  task: 'Tarea',
  milestone: 'Hito',
  request: 'Solicitud',
  activity: 'Actividad',
};

/** One exported row. Dates are YYYY-MM-DD. */
export interface ScheduleExportRow {
  kind: ScheduleRowKind;
  /** Group of the row ("Tareas", a responsible, "Solicitudes vinculadas"). */
  group: string;
  name: string;
  responsible: string;
  start: string;
  /** Planned end (a request without target date has none). */
  plannedEnd: string | null;
  actualEnd: string | null;
  /** Where the timeline bar ends (real end, planned end, or today for an open item). */
  barEnd: string;
  statusLabel: string;
  /** Color key of the bar (the screen's visual status). */
  visual: VisualStatus;
  progress: number | null;
  /** Days late: open and past its planned end (until today), or closed after it. */
  delayDays: number;
  open: boolean;
}

export interface ScheduleExportGroup {
  title: string;
  rows: ScheduleExportRow[];
}

export interface ScheduleExportModel {
  title: string;
  projectName: string;
  companyName: string;
  today: string;
  generatedAt: Date;
  viewerEmail: string;
  /** The project row (dates and status of the project), when it has a schedule. */
  project: ScheduleExportRow | null;
  groups: ScheduleExportGroup[];
  total: number;
  groupByResponsible: boolean;
  brand: PortfolioExportBrand;
}

export interface ScheduleExportRequest {
  groupByResponsible: boolean;
}

/** Parses the request body (never throws). */
export function parseScheduleExportRequest(body: unknown): ScheduleExportRequest {
  const b = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
  return { groupByResponsible: b.groupByResponsible === true };
}

function delay(plannedEnd: string | null, actualEnd: string | null, open: boolean, today: string): number {
  if (!plannedEnd) return 0;
  if (open) return today > plannedEnd ? diasEntre(plannedEnd, today) : 0;
  return actualEnd && actualEnd > plannedEnd ? diasEntre(plannedEnd, actualEnd) : 0;
}

/** The project itself as the first row (its dates and status). */
export function projectRowOf(name: string, s: ProjectScheduleDto, today: string): ScheduleExportRow {
  const open = !isClosedStatus(s.status);
  const d = delay(s.plannedEndDate, s.actualEndDate, open, today);
  return {
    kind: 'project',
    group: 'Proyecto',
    name,
    responsible: '',
    start: s.startDate,
    plannedEnd: s.plannedEndDate,
    actualEnd: s.actualEndDate,
    barEnd: s.actualEndDate ?? (open && d > 0 ? today : s.plannedEndDate),
    statusLabel: PROJECT_STATUS_LABELS[s.status],
    visual: s.status === 'finished' ? 'hecha' : s.status === 'cancelled' ? 'cancelada' : d > 0 ? 'vencida' : 'en_curso',
    progress: s.progress,
    delayDays: d,
    open,
  };
}

export function buildScheduleExportModel(
  c: CronogramaDto,
  meta: {
    projectName: string;
    companyName: string;
    schedule: ProjectScheduleDto | null;
    generatedAt: Date;
    viewerEmail: string;
    groupByResponsible: boolean;
  }
): ScheduleExportModel {
  const today = c.hoy;
  const tasks: ScheduleExportRow[] = c.tasks.map((t) => {
    const visual = estadoVisualTarea(t, today);
    const open = t.status !== 'hecha';
    return {
      kind: t.isMilestone ? 'milestone' : 'task',
      group: t.responsible?.name ?? 'Sin responsable',
      name: t.title,
      responsible: t.responsible?.name ?? '',
      start: t.startDate,
      plannedEnd: t.endDate,
      actualEnd: null,
      barEnd: open && today > t.endDate ? today : t.endDate,
      statusLabel: ESTADO_VISUAL_LABELS[visual],
      visual,
      progress: t.progress ?? (t.status === 'hecha' ? 100 : null),
      delayDays: delay(t.endDate, null, open, today),
      open,
    };
  });

  const requests: ScheduleExportRow[] = [];
  for (const s of c.requests) {
    const f = fechasDeSolicitud(s, today);
    const closed = solicitudCerrada(s.idStatus);
    const actualEnd = closed ? f.fin : null;
    requests.push({
      kind: 'request',
      group: 'Solicitudes vinculadas',
      name: `#${s.idRequest} ${s.subject}`,
      responsible: '',
      start: f.inicio,
      plannedEnd: s.targetDate,
      actualEnd,
      barEnd: f.fin,
      statusLabel: s.estado ?? ESTADO_VISUAL_LABELS[f.estadoVisual],
      visual: f.estadoVisual,
      progress: closed ? 100 : null,
      delayDays: delay(s.targetDate, actualEnd, !closed, today),
      open: !closed,
    });
    for (const a of s.actividades) {
      const fa = fechasDeActividad(a, f.inicio, today);
      const aClosed = solicitudCerrada(a.idStatus);
      const aEnd = aClosed ? (a.resolvedAt ?? a.endDate ?? fa.fin) : null;
      requests.push({
        kind: 'activity',
        group: 'Solicitudes vinculadas',
        name: a.task,
        responsible: a.assignedTo ?? '',
        start: fa.inicio,
        plannedEnd: a.endDate,
        actualEnd: aEnd,
        barEnd: fa.fin,
        statusLabel: a.status ?? ESTADO_VISUAL_LABELS[fa.estadoVisual],
        visual: fa.estadoVisual,
        progress: aClosed ? 100 : null,
        delayDays: delay(a.endDate, aEnd, !aClosed, today),
        open: !aClosed,
      });
    }
  }

  // Same grouping as the screen (components/proyectos/cronograma/modelo.ts gruposGantt).
  const groups: ScheduleExportGroup[] = [];
  if (meta.groupByResponsible) {
    const names = [...new Set(tasks.map((t) => t.group))].sort((a, b) => (a === 'Sin responsable' ? 1 : b === 'Sin responsable' ? -1 : a.localeCompare(b, 'es')));
    for (const n of names) groups.push({ title: n, rows: tasks.filter((t) => t.group === n) });
  } else if (tasks.length > 0) {
    groups.push({ title: 'Tareas', rows: tasks.map((t) => ({ ...t, group: 'Tareas' })) });
  }
  if (requests.length > 0) groups.push({ title: 'Solicitudes vinculadas', rows: requests });

  return {
    title: 'Cronograma del proyecto',
    projectName: meta.projectName,
    companyName: meta.companyName,
    today,
    generatedAt: meta.generatedAt,
    viewerEmail: meta.viewerEmail,
    project: meta.schedule ? projectRowOf(meta.projectName, meta.schedule, today) : null,
    groups,
    total: groups.reduce((s, g) => s + g.rows.length, 0),
    groupByResponsible: meta.groupByResponsible,
    brand: pickPortfolioBrand([meta.companyName]),
  };
}

/** Bar colors of the Excel timeline, by visual status (same hues as the screen, Mantine palette). */
export const SCHEDULE_VISUAL_COLOR: Record<VisualStatus, string> = {
  'pendiente': '#868e96',
  en_curso: '#228be6',
  hecha: '#40c057',
  bloqueada: '#fd7e14',
  'abierta': '#15aabf',
  'vencida': '#fa5252',
  cancelada: '#495057',
};

/** File name: cronograma-<project>-YYYY-MM-DD.xlsx (ASCII only). */
export function scheduleFileName(model: ScheduleExportModel): string {
  const slug = model.projectName
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 50);
  return `cronograma${slug ? `-${slug}` : ''}-${model.today}.xlsx`;
}
