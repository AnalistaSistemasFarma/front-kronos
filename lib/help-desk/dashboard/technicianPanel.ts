import type { CaseStatusGroup, HelpdeskCaseDetail } from './aggregate';
import { normalizeText } from './caseFilters';

/**
 * Dashboard Helpdesk · technician panel (pure, client side).
 * The panel loads every case of one technician and filters/groups them in the
 * browser: status (open / resolved / cancelled), creation date range, area
 * (department), category, subcategory and activity («artículo»).
 */

export type PanelStatus = 'all' | CaseStatusGroup;

export const GROUP_DIMENSIONS = ['department', 'category', 'subcategory', 'activity'] as const;
export type GroupDimension = (typeof GROUP_DIMENSIONS)[number];

export const GROUP_LABELS: Record<GroupDimension, string> = {
  department: 'Área',
  category: 'Categoría',
  subcategory: 'Subcategoría',
  activity: 'Artículo (actividad)',
};

export interface TechnicianPanelFilters {
  status: PanelStatus;
  /** YYYY-MM-DD, inclusive; '' = no limit. */
  from: string;
  to: string;
  department: string[];
  category: string[];
  subcategory: string[];
  activity: string[];
  search: string;
}

export const EMPTY_PANEL_FILTERS: TechnicianPanelFilters = {
  status: 'all',
  from: '',
  to: '',
  department: [],
  category: [],
  subcategory: [],
  activity: [],
  search: '',
};

/** Date range that matches the dashboard year/month filter ('' = all). */
export function rangeFromYearMonth(year?: number | null, month?: number | null): { from: string; to: string } {
  if (!year) return { from: '', to: '' };
  if (!month) return { from: `${year}-01-01`, to: `${year}-12-31` };
  const mm = String(month).padStart(2, '0');
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return { from: `${year}-${mm}-01`, to: `${year}-${mm}-${String(lastDay).padStart(2, '0')}` };
}

function matchesBase(c: HelpdeskCaseDetail, f: TechnicianPanelFilters, skip?: GroupDimension | 'status'): boolean {
  if (skip !== 'status' && f.status !== 'all' && c.statusGroup !== f.status) return false;
  if (f.from && (!c.createdAt || c.createdAt < f.from)) return false;
  if (f.to && (!c.createdAt || c.createdAt > f.to)) return false;
  for (const dim of GROUP_DIMENSIONS) {
    if (dim === skip) continue;
    const selected = f[dim];
    if (selected.length > 0 && !selected.includes(c[dim])) return false;
  }
  const search = normalizeText(f.search);
  if (search) {
    const haystack = normalizeText(
      [c.id, c.subject, c.status, c.company, c.department, c.caseType, c.category, c.subcategory, c.activity].join(' ')
    );
    if (!haystack.includes(search)) return false;
  }
  return true;
}

export function filterPanelCases(cases: HelpdeskCaseDetail[], f: TechnicianPanelFilters): HelpdeskCaseDetail[] {
  return cases.filter((c) => matchesBase(c, f));
}

export interface StatusSummary {
  all: number;
  open: number;
  resolved: number;
  cancelled: number;
  /** Average days to resolve (resolved with closing date only). */
  avgResolutionDays: number | null;
}

/** Counts per status, applying every filter EXCEPT the status one (so the chips always show their totals). */
export function summarizeStatus(cases: HelpdeskCaseDetail[], f: TechnicianPanelFilters): StatusSummary {
  const base = cases.filter((c) => matchesBase(c, f, 'status'));
  const measured = base.filter((c) => c.resolutionDays != null);
  const avg = measured.length
    ? Math.round((measured.reduce((s, c) => s + (c.resolutionDays ?? 0), 0) / measured.length) * 10) / 10
    : null;
  return {
    all: base.length,
    open: base.filter((c) => c.statusGroup === 'open').length,
    resolved: base.filter((c) => c.statusGroup === 'resolved').length,
    cancelled: base.filter((c) => c.statusGroup === 'cancelled').length,
    avgResolutionDays: avg,
  };
}

export interface GroupCount {
  name: string;
  total: number;
  /** 0-100 over the cases of the group list. */
  percent: number;
  open: number;
  resolved: number;
  cancelled: number;
}

/**
 * Groups by one dimension. It applies every filter except the one of that same
 * dimension, so the list keeps all its values and a click can switch between them.
 */
export function groupPanelCases(
  cases: HelpdeskCaseDetail[],
  f: TechnicianPanelFilters,
  dim: GroupDimension
): GroupCount[] {
  const base = cases.filter((c) => matchesBase(c, f, dim));
  const map = new Map<string, GroupCount>();
  for (const c of base) {
    const name = c[dim];
    const g = map.get(name) ?? { name, total: 0, percent: 0, open: 0, resolved: 0, cancelled: 0 };
    g.total += 1;
    g[c.statusGroup] += 1;
    map.set(name, g);
  }
  const total = base.length || 1;
  return [...map.values()]
    .map((g) => ({ ...g, percent: Math.round((g.total / total) * 1000) / 10 }))
    .sort((a, b) => b.total - a.total || a.name.localeCompare(b.name, 'es'));
}

/** Click on a group row: select it, or clear it when it is the only one selected. */
export function toggleGroupValue(f: TechnicianPanelFilters, dim: GroupDimension, value: string): TechnicianPanelFilters {
  const current = f[dim];
  const next = current.length === 1 && current[0] === value ? [] : [value];
  return { ...f, [dim]: next };
}

export function countPanelFilters(f: TechnicianPanelFilters): number {
  return [
    f.status !== 'all',
    f.from !== '' || f.to !== '',
    ...GROUP_DIMENSIONS.map((d) => f[d].length > 0),
    normalizeText(f.search) !== '',
  ].filter(Boolean).length;
}
