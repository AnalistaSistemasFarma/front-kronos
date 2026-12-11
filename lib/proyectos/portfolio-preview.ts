/**
 * Project preview of the portfolio timeline (2026-12-11, requested by Nicolás: a complete preview
 * when hovering a project). Pure builder: it turns what GET /api/proyectos
 * already returns into the ordered sections the hover card shows. No extra request per hover.
 * Tested in __tests__/portfolio-preview.test.ts.
 */
import { fechaCortaIso } from './cronograma-rules';
import { markdownToPlainText } from './markdown-plain';
import { responsiblesOf } from './portfolio-view';
import { PROJECT_HEALTH_LABELS, PROJECT_STATUS_LABELS, isClosedStatus, type ProjectHealth, type ProjectStatus } from './schedule-rules';
import type { AgenteMiniDto, PersonaAvatarDto, ProyectoResumenDto } from './tipos';
import { priorityLabel, type ProjectPriority } from './priority-rules';

export const PREVIEW_DESCRIPTION_MAX = 220;

export interface PreviewCount {
  key: 'openTasks' | 'requests' | 'emails' | 'conversations' | 'files';
  label: string;
  value: number;
}

export interface ProjectPreview {
  idProject: number;
  name: string;
  company: string;
  /** Project priority (2026-12-11); value null = "Sin prioridad". Null when the response has no schedule. */
  priority: { value: ProjectPriority | null; label: string } | null;
  status: { value: ProjectStatus; label: string } | null;
  /** Health only while the project is open (a closed project shows its status). */
  health: { value: ProjectHealth; label: string } | null;
  dates: { start: string; plannedEnd: string; actualEnd: string | null; suggested: boolean } | null;
  progress: number | null;
  responsibles: PersonaAvatarDto[];
  /** Members that are not responsibles (they already show above). */
  members: PersonaAvatarDto[];
  /** Members not carried by the list (memberCount minus the ones shown in either group). */
  moreMembers: number;
  /** "Ana, Luis, Pedro y 4 más" (first names), or "" without members to show. */
  membersSummary: string;
  agents: AgenteMiniDto[];
  description: string | null;
  counts: PreviewCount[];
  lastActivity: string | null;
}

function shorten(text: string, max: number): string {
  if (text.length <= max) return text;
  const cut = text.slice(0, max);
  const space = cut.lastIndexOf(' ');
  return `${(space > max * 0.6 ? cut.slice(0, space) : cut).trimEnd()}…`;
}

/** "hace 5 min", "hace 3 h", "ayer", "hace 4 días" or a short date. `now` is injectable for tests. */
export function relativeActivity(iso: string | null | undefined, now: Date = new Date()): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  const minutes = Math.floor((now.getTime() - d.getTime()) / 60000);
  if (minutes < 1) return 'hace un momento';
  if (minutes < 60) return `hace ${minutes} min`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `hace ${hours} h`;
  const days = Math.floor(hours / 24);
  if (days === 1) return 'ayer';
  if (days < 7) return `hace ${days} días`;
  // Bogotá day (UTC-5, no daylight saving).
  const day = new Date(d.getTime() - 5 * 3600000).toISOString().slice(0, 10);
  return fechaCortaIso(day, now.getUTCFullYear());
}

/** First names of the first three members and "y N más" for the rest. */
export function membersSummaryOf(members: readonly PersonaAvatarDto[], notCarried: number): string {
  const names = members.slice(0, 3).map((m) => m.name.trim().split(/\s+/)[0]).join(', ');
  const rest = Math.max(0, members.length - 3) + notCarried;
  if (!names) return rest > 0 ? `${rest} ${rest === 1 ? 'miembro' : 'miembros'}` : '';
  return rest > 0 ? `${names} y ${rest} más` : names;
}

/** Ordered preview of a project for the hover card. */
export function buildProjectPreview(p: ProyectoResumenDto, now: Date = new Date()): ProjectPreview {
  const s = p.schedule ?? null;
  const year = s ? Number(s.today.slice(0, 4)) : now.getUTCFullYear();
  const responsibles = responsiblesOf(p);
  const responsibleIds = new Set(responsibles.map((r) => r.id));
  const members = (p.members ?? []).filter((m) => !responsibleIds.has(m.id));
  const shown = responsibles.length + members.length;
  const description = p.description ? markdownToPlainText(p.description).replace(/\s+/g, ' ').trim() : '';

  const counts: PreviewCount[] = [];
  if (p.openTaskCount !== undefined) counts.push({ key: 'openTasks', label: p.openTaskCount === 1 ? 'tarea abierta' : 'tareas abiertas', value: p.openTaskCount });
  if (p.requestCount !== undefined) counts.push({ key: 'requests', label: p.requestCount === 1 ? 'solicitud vinculada' : 'solicitudes vinculadas', value: p.requestCount });
  if (p.emailCount !== undefined && p.emailCount > 0) counts.push({ key: 'emails', label: p.emailCount === 1 ? 'correo vinculado' : 'correos vinculados', value: p.emailCount });
  counts.push({ key: 'conversations', label: p.conversationCount === 1 ? 'conversación' : 'conversaciones', value: p.conversationCount });
  if (p.fileCount > 0) counts.push({ key: 'files', label: p.fileCount === 1 ? 'archivo' : 'archivos', value: p.fileCount });

  return {
    idProject: p.idProject,
    name: p.name,
    company: p.company.companyName,
    priority: s ? { value: s.priority ?? null, label: priorityLabel(s.priority) } : null,
    status: s ? { value: s.status, label: PROJECT_STATUS_LABELS[s.status] } : null,
    health: s && !isClosedStatus(s.status) ? { value: s.health, label: PROJECT_HEALTH_LABELS[s.health] } : null,
    dates: s
      ? {
          start: fechaCortaIso(s.startDate, year),
          plannedEnd: fechaCortaIso(s.plannedEndDate, year),
          actualEnd: s.actualEndDate ? fechaCortaIso(s.actualEndDate, year) : null,
          suggested: s.datesSuggested,
        }
      : null,
    progress: s ? s.progress : null,
    responsibles,
    members,
    moreMembers: Math.max(0, p.memberCount - shown),
    membersSummary: membersSummaryOf(members, Math.max(0, p.memberCount - shown)),
    agents: p.agents,
    description: description ? shorten(description, PREVIEW_DESCRIPTION_MAX) : null,
    counts,
    lastActivity: relativeActivity(p.lastActivityAt ?? p.updatedAt, now),
  };
}
