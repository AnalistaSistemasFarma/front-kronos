/**
 * Projects portfolio view (2026-12-10): the filtering and grouping the screen applies, in one pure
 * module so the export (PDF / Excel) shows EXACTLY what the person sees. Used by
 * components/proyectos/ProyectosPage.tsx and app/api/proyectos/portfolio/export/route.ts.
 */
import { matchesPortfolioFilter, type PortfolioFilter, type PortfolioItem } from './schedule-rules';
import { comparePortfolio, DEFAULT_PORTFOLIO_SORT, type PortfolioSort, type SortableProject } from './priority-rules';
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
    priority: s.priority ?? null,
  };
}

function hasActiveFilter(f: PortfolioFilter): boolean {
  return (
    f.statuses.length > 0 ||
    (f.healths?.length ?? 0) > 0 ||
    f.companyId !== null ||
    f.responsibleIds.length > 0 ||
    !!f.from ||
    !!f.to ||
    (f.priorities?.length ?? 0) > 0
  );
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

/** Sort fields of a project (lib/proyectos/priority-rules.ts). Without a schedule: nulls (last). */
export function sortableOf(p: ProyectoResumenDto): SortableProject {
  const s = p.schedule;
  return {
    idProject: p.idProject,
    name: p.name,
    priority: s?.priority ?? null,
    health: s?.health ?? null,
    plannedEndDate: s?.plannedEndDate ?? null,
    progress: s ? s.progress : null,
  };
}

/** Portfolio order ("Ordenar por", 2026-12-11): a sorted copy, the same on the screen and in the export. */
export function sortPortfolioProjects<T extends ProyectoResumenDto>(projects: readonly T[], sort: PortfolioSort = DEFAULT_PORTFOLIO_SORT): T[] {
  const keyed = projects.map((p) => ({ p, k: sortableOf(p) }));
  keyed.sort((a, b) => comparePortfolio(a.k, b.k, sort));
  return keyed.map((x) => x.p);
}

export interface PortfolioGroup<T extends ProyectoResumenDto = ProyectoResumenDto> {
  company: string;
  items: { project: T; schedule: ProjectScheduleDto }[];
}

/**
 * Grouping of the timeline and the export: by company (A-Z), and inside each group in the portfolio
 * order (`sort`, default priority, then health, then planned end; 2026-12-11).
 */
export function groupPortfolioByCompany<T extends ProyectoResumenDto>(projects: readonly T[], sort: PortfolioSort = DEFAULT_PORTFOLIO_SORT): PortfolioGroup<T>[] {
  const m = new Map<string, { project: T; schedule: ProjectScheduleDto }[]>();
  for (const p of sortPortfolioProjects(projects, sort)) {
    if (!p.schedule) continue;
    const k = p.company.companyName;
    m.set(k, [...(m.get(k) ?? []), { project: p, schedule: p.schedule }]);
  }
  return [...m.entries()].sort(([a], [b]) => a.localeCompare(b, 'es')).map(([company, items]) => ({ company, items }));
}
