/**
 * Agenda of the Projects panel on phones (2026-12-25): the same projects the list shows, grouped by
 * planned end. PURE module. It has no rule of its own for "overdue": it reads the health the server
 * already computed (schedule-rules computeHealth), with calendar days in Bogotá.
 */
import { diasEntre } from './cronograma-rules';
import { sortPortfolioProjects } from './portfolio-view';
import { isClosedStatus, PROJECT_HEALTH_LABELS, PROJECT_STATUS_LABELS } from './schedule-rules';
import type { PortfolioSort } from './priority-rules';
import type { ProyectoResumenDto } from './tipos';

/** The agenda is the list ordered by planned end, so that is the default order on a phone. */
export const AGENDA_SORT: PortfolioSort = 'end';
/** Overdue projects shown before «Ver los N». */
export const OVERDUE_PREVIEW = 5;

const MONTHS = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];

export interface AgendaMonth<T> {
  /** YYYY-MM */
  key: string;
  label: string;
  items: T[];
}

export interface Agenda<T> {
  overdue: T[];
  months: AgendaMonth<T>[];
  noDate: T[];
  /** Finished and cancelled, the last one closed first. */
  closed: T[];
}

/** Planned end a person or a task gave; null when the project has none (the server only proposes one). */
export function plannedEndOf(p: Pick<ProyectoResumenDto, 'schedule'>): string | null {
  const s = p.schedule;
  return !s || s.plannedEndMissing ? null : s.plannedEndDate || null;
}

export function isClosedProject(p: Pick<ProyectoResumenDto, 'schedule'>): boolean {
  return p.schedule !== undefined && isClosedStatus(p.schedule.status);
}

/** Date shown at the left of a row: the real end once closed, the planned end while open. */
export function rowDateOf(p: Pick<ProyectoResumenDto, 'schedule'>): string | null {
  return isClosedProject(p) ? (p.schedule?.actualEndDate ?? null) : plannedEndOf(p);
}

export function monthLabel(key: string, today: string): string {
  const month = `Vencen en ${MONTHS[Number(key.slice(5, 7)) - 1]}`;
  return key.slice(0, 4) === today.slice(0, 4) ? month : `${month} de ${key.slice(0, 4)}`;
}

export function buildAgenda<T extends ProyectoResumenDto>(projects: readonly T[], today: string): Agenda<T> {
  const agenda: Agenda<T> = { overdue: [], months: [], noDate: [], closed: [] };
  for (const p of sortPortfolioProjects(projects, AGENDA_SORT)) {
    const end = plannedEndOf(p);
    if (isClosedProject(p)) agenda.closed.push(p);
    else if (!end) agenda.noDate.push(p);
    else if (p.schedule?.health === 'delayed') agenda.overdue.push(p);
    else {
      const key = end.slice(0, 7);
      const last = agenda.months[agenda.months.length - 1];
      if (last?.key === key) last.items.push(p);
      else agenda.months.push({ key, label: monthLabel(key, today), items: [p] });
    }
  }
  agenda.closed.sort((a, b) => (b.schedule?.actualEndDate ?? '').localeCompare(a.schedule?.actualEndDate ?? ''));
  return agenda;
}

export type RowTone = 'late' | 'risk' | null;

/** What the row says about its state. Nothing for a project that runs on time (the date is enough) nor for an archived one. */
export function rowStateOf(p: Pick<ProyectoResumenDto, 'schedule' | 'archived'>, today: string): { text: string; tone: RowTone } | null {
  const s = p.schedule;
  if (!s) return null;
  if (isClosedStatus(s.status)) return { text: PROJECT_STATUS_LABELS[s.status], tone: null };
  if (p.archived) return null;
  const end = plannedEndOf(p);
  if (end && s.health === 'delayed') {
    const days = diasEntre(end, today);
    return { text: `${days} ${days === 1 ? 'día' : 'días'} de atraso`, tone: 'late' };
  }
  if (end && s.health === 'at_risk') return { text: end === today ? 'En riesgo, vence hoy' : PROJECT_HEALTH_LABELS.at_risk, tone: 'risk' };
  if (s.status !== 'in_progress') return { text: PROJECT_STATUS_LABELS[s.status], tone: null };
  return end === today ? { text: 'Vence hoy', tone: null } : null;
}
