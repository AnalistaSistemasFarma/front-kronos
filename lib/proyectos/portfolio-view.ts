/**
 * Projects portfolio view (2026-12-10): the filtering and grouping the screen applies, in one pure
 * module so the export (PDF / Excel) shows EXACTLY what the person sees. Used by
 * components/proyectos/ProyectosPage.tsx and app/api/proyectos/portfolio/export/route.ts.
 */
import { matchesPortfolioFilter, type PortfolioFilter, type PortfolioItem } from './schedule-rules';
import type { PersonaAvatarDto, ProjectScheduleDto, ProyectoResumenDto } from './tipos';

/** Responsible people of a project (owner first); an older response only carries the owner. */
export function responsiblesOf(p: ProyectoResumenDto): PersonaAvatarDto[] {
  if (p.responsibles) return p.responsibles;
  return p.owner ? [{ ...p.owner, avatarUrl: null }] : [];
}

/** Portfolio fields of a project (schedule-rules), or null when the response has no schedule. */
export function portfolioItemOf(p: ProyectoResumenDto): PortfolioItem | null {
  const s = p.schedule;
  if (!s) return null;
  return {
    status: s.status,
    health: s.health,
    startDate: s.startDate,
    plannedEndDate: s.plannedEndDate,
    actualEndDate: s.actualEndDate,
    companyId: p.company.idCompany,
    responsibleIds: responsiblesOf(p).map((r) => r.id),
  };
}

function hasActiveFilter(f: PortfolioFilter): boolean {
  return f.statuses.length > 0 || (f.healths?.length ?? 0) > 0 || f.companyId !== null || f.responsibleIds.length > 0 || !!f.from || !!f.to;
}

/**
 * Projects that the list shows: portfolio filters (only when the portfolio is on) and then the
 * free-text search (name, company, description, agent).
 */
export function filterPortfolioProjects<T extends ProyectoResumenDto>(projects: readonly T[], filter: PortfolioFilter, search: string, portfolio: boolean): T[] {
  const q = search.trim().toLowerCase();
  const list =
    portfolio && hasActiveFilter(filter)
      ? projects.filter((p) => {
          const item = portfolioItemOf(p);
          return item !== null && matchesPortfolioFilter(item, filter);
        })
      : [...projects];
  if (!q) return list;
  return list.filter(
    (p) =>
      p.name.toLowerCase().includes(q) ||
      p.company.companyName.toLowerCase().includes(q) ||
      (p.description ?? '').toLowerCase().includes(q) ||
      p.agents.some((a) => a.displayName.toLowerCase().includes(q))
  );
}

export interface PortfolioGroup<T extends ProyectoResumenDto = ProyectoResumenDto> {
  company: string;
  items: { project: T; schedule: ProjectScheduleDto }[];
}

/** Grouping of the timeline: by company (A-Z), and inside by start date, then name. */
export function groupPortfolioByCompany<T extends ProyectoResumenDto>(projects: readonly T[]): PortfolioGroup<T>[] {
  const m = new Map<string, { project: T; schedule: ProjectScheduleDto }[]>();
  for (const p of projects) {
    if (!p.schedule) continue;
    const k = p.company.companyName;
    m.set(k, [...(m.get(k) ?? []), { project: p, schedule: p.schedule }]);
  }
  return [...m.entries()]
    .sort(([a], [b]) => a.localeCompare(b, 'es'))
    .map(([company, items]) => ({
      company,
      items: items.sort((a, b) =>
        a.schedule.startDate < b.schedule.startDate ? -1 : a.schedule.startDate > b.schedule.startDate ? 1 : a.project.name.localeCompare(b.project.name, 'es')
      ),
    }));
}
