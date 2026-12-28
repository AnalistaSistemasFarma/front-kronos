/**
 * Projects portfolio export (2026-12-10, Nicolás Rivera, SynerLink testing conv 6 msg 1780):
 * PDF and Excel of the CURRENT view (same filters, search and grouping by company as the screen,
 * lib/proyectos/portfolio-view.ts).
 *
 * Brand: GSS by default. When the view is narrowed to ONE company (company filter, or every
 * project left belongs to the same company) the export uses that company's brand theme from
 * lib/my-dashboards/themes.ts (the "Mis tableros" catalog: logo, colors, font). Companies without
 * official assets in the repo (Farmalógica, Ryan, Kelab, Abamia, Meditrack) keep the GSS logo and
 * font with the company accent color; `brand.official` tells which case it is.
 *
 * Pure module (no I/O): the route reads the logo and renders the PDF / workbook.
 * Every text that comes from the database goes through esc() in the HTML.
 */
import { DASHBOARD_THEMES, type DashboardTheme } from '../my-dashboards/themes';
import { diasEntre, fechaCortaIso, fechaLargaIso } from './cronograma-rules';
import { groupPortfolioByCompany, responsiblesOf, type PortfolioGroup } from './portfolio-view';
import {
  isClosedStatus,
  PROJECT_HEALTH_LABELS,
  PROJECT_STATUS_LABELS,
  type PortfolioFilter,
  type ProjectHealth,
  type ProjectStatus,
} from './schedule-rules';
import type { ProyectoResumenDto } from './tipos';
import {
  DEFAULT_PORTFOLIO_SORT,
  isPortfolioSort,
  PORTFOLIO_SORT_LABELS,
  PRIORITY_FILTER_VALUES,
  priorityFilterLabel,
  priorityLabel,
  type PortfolioSort,
  type PriorityFilterValue,
  type ProjectPriority,
} from './priority-rules';
import { brandName, brandText } from '../brand/config';

export type PortfolioExportFormat = 'pdf' | 'xlsx';

/** One exported row (same columns in PDF and Excel). Dates are YYYY-MM-DD. */
export interface PortfolioExportRow {
  idProject: number;
  project: string;
  company: string;
  responsibles: string;
  /** Project priority (2026-12-11); null = "Sin prioridad". */
  priority: ProjectPriority | null;
  priorityLabel: string;
  status: ProjectStatus;
  statusLabel: string;
  health: ProjectHealth;
  healthLabel: string;
  startDate: string;
  plannedEndDate: string;
  actualEndDate: string | null;
  progress: number;
  /** Days past the planned end of an open project (0 = not delayed). */
  delayDays: number;
  datesSuggested: boolean;
}

export interface PortfolioExportGroup {
  company: string;
  rows: PortfolioExportRow[];
}

export interface PortfolioExportBrand {
  theme: DashboardTheme;
  /** Company the brand was chosen for; null = GSS default (several companies). */
  companyName: string | null;
  /** The theme has official assets (logo, palette, font). False = GSS look with the company accent. */
  official: boolean;
}

export interface PortfolioExportModel {
  title: string;
  today: string;
  generatedAt: Date;
  viewerEmail: string;
  filtersText: string;
  groups: PortfolioExportGroup[];
  total: number;
  brand: PortfolioExportBrand;
}

/** Same filter shape the screen sends, validated (unknown values are dropped). */
export interface PortfolioExportRequest {
  format: PortfolioExportFormat;
  filter: PortfolioFilter;
  search: string;
  /** "Ordenar por" of the screen (2026-12-11); default priority. */
  sort: PortfolioSort;
}

const STATUSES: readonly ProjectStatus[] = ['planned', 'in_progress', 'on_hold', 'finished', 'cancelled'];
const HEALTHS: readonly ProjectHealth[] = ['on_track', 'at_risk', 'delayed', 'closed'];
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

function stringList(v: unknown, max: number): string[] {
  return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && x.length > 0 && x.length <= 200).slice(0, max) : [];
}

/** Parses the export request body. Never throws: anything odd becomes "no filter". */
export function parsePortfolioExportRequest(format: unknown, body: unknown): PortfolioExportRequest {
  const b = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
  const f = (b.filter && typeof b.filter === 'object' ? b.filter : {}) as Record<string, unknown>;
  const companyId = Number(f.companyId);
  const date = (v: unknown) => (typeof v === 'string' && ISO_DATE.test(v) ? v : null);
  return {
    format: format === 'pdf' ? 'pdf' : 'xlsx',
    search: typeof b.search === 'string' ? b.search.slice(0, 200) : '',
    sort: isPortfolioSort(b.sort) ? b.sort : DEFAULT_PORTFOLIO_SORT,
    filter: {
      statuses: stringList(f.statuses, 10).filter((s): s is ProjectStatus => (STATUSES as readonly string[]).includes(s)),
      healths: stringList(f.healths, 10).filter((s): s is ProjectHealth => (HEALTHS as readonly string[]).includes(s)),
      companyId: f.companyId !== null && f.companyId !== undefined && Number.isInteger(companyId) && companyId > 0 ? companyId : null,
      responsibleIds: stringList(f.responsibleIds, 100),
      from: date(f.from),
      to: date(f.to),
      priorities: [...new Set(stringList(f.priorities, 10).filter((s): s is PriorityFilterValue => (PRIORITY_FILTER_VALUES as readonly string[]).includes(s)))],
    },
  };
}

/** Theme of a company name (dbo.company.company), or null when the catalog has none. */
export function themeForCompany(companyName: string): DashboardTheme | null {
  const n = companyName.trim().toUpperCase();
  return Object.values(DASHBOARD_THEMES).find((t) => t.companyNames.some((c) => c.trim().toUpperCase() === n)) ?? null;
}

/** GSS by default; the company's brand when the view is narrowed to one company. */
export function pickPortfolioBrand(companies: readonly string[]): PortfolioExportBrand {
  const distinct = [...new Set(companies.map((c) => c.trim()))];
  const gss = DASHBOARD_THEMES.gss;
  if (distinct.length !== 1) return { theme: gss, companyName: null, official: true };
  const theme = themeForCompany(distinct[0]);
  if (!theme) return { theme: gss, companyName: distinct[0], official: false };
  return { theme, companyName: distinct[0], official: theme.official };
}

export function exportRowOf(p: ProyectoResumenDto, today: string): PortfolioExportRow | null {
  const s = p.schedule;
  if (!s) return null;
  const open = !isClosedStatus(s.status);
  return {
    idProject: p.idProject,
    project: p.name,
    company: p.company.companyName,
    responsibles: responsiblesOf(p)
      .map((r) => r.name)
      .join(', '),
    priority: s.priority ?? null,
    priorityLabel: priorityLabel(s.priority),
    status: s.status,
    statusLabel: PROJECT_STATUS_LABELS[s.status],
    health: s.health,
    healthLabel: PROJECT_HEALTH_LABELS[s.health],
    startDate: s.startDate,
    plannedEndDate: s.plannedEndDate,
    actualEndDate: s.actualEndDate,
    progress: s.progress,
    delayDays: open && today > s.plannedEndDate ? diasEntre(s.plannedEndDate, today) : 0,
    datesSuggested: s.datesSuggested,
  };
}

/** Plain-language summary of the applied filters, for the header of both files. */
export function describePortfolioFilters(
  req: Pick<PortfolioExportRequest, 'filter' | 'search'> & { sort?: PortfolioSort },
  names: { companies: ReadonlyMap<number, string>; people: ReadonlyMap<string, string> }
): string {
  const f = req.filter;
  const parts: string[] = [];
  if (f.statuses.length) parts.push(`Estado: ${f.statuses.map((s) => PROJECT_STATUS_LABELS[s]).join(', ')}`);
  if (f.healths?.length) parts.push(`Salud: ${f.healths.map((h) => PROJECT_HEALTH_LABELS[h]).join(', ')}`);
  if (f.companyId !== null) parts.push(`Empresa: ${names.companies.get(f.companyId) ?? f.companyId}`);
  if (f.responsibleIds.length) parts.push(`Responsable: ${f.responsibleIds.map((id) => names.people.get(id) ?? 'persona sin proyectos visibles').join(', ')}`);
  if (f.from || f.to) parts.push(`Fechas: ${f.from ? fechaCortaIso(f.from) + ` ${f.from.slice(0, 4)}` : '…'} a ${f.to ? fechaCortaIso(f.to) + ` ${f.to.slice(0, 4)}` : '…'}`);
  if (f.priorities?.length) parts.push(`Prioridad: ${f.priorities.map(priorityFilterLabel).join(', ')}`);
  if (req.search.trim()) parts.push(`Búsqueda: "${req.search.trim()}"`);
  const text = parts.length ? parts.join(' · ') : 'Sin filtros (todos los proyectos activos)';
  // The order is not a filter: it is told only when it is not the default one.
  return req.sort && req.sort !== DEFAULT_PORTFOLIO_SORT ? `${text} · Orden: ${PORTFOLIO_SORT_LABELS[req.sort]}` : text;
}

export function buildPortfolioExportModel(
  projects: readonly ProyectoResumenDto[],
  meta: { today: string; generatedAt: Date; viewerEmail: string; filtersText: string; companyFilterName: string | null; sort?: PortfolioSort }
): PortfolioExportModel {
  const groups: PortfolioExportGroup[] = groupPortfolioByCompany(projects, meta.sort ?? DEFAULT_PORTFOLIO_SORT).map((g: PortfolioGroup) => ({
    company: g.company,
    rows: g.items.map((i) => exportRowOf(i.project, meta.today)).filter((r): r is PortfolioExportRow => r !== null),
  }));
  const companies = meta.companyFilterName ? [meta.companyFilterName] : groups.map((g) => g.company);
  return {
    title: 'Portafolio de proyectos',
    today: meta.today,
    generatedAt: meta.generatedAt,
    viewerEmail: meta.viewerEmail,
    filtersText: meta.filtersText,
    groups,
    total: groups.reduce((s, g) => s + g.rows.length, 0),
    brand: pickPortfolioBrand(companies),
  };
}

/* ─────────────────────────────── PDF (HTML) ─────────────────────────────── */

export function esc(value: unknown): string {
  return String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] as string);
}

/** dd/mm/aaaa, the Latin date format of the documents. */
export function latinDate(iso: string | null): string {
  if (!iso || !ISO_DATE.test(iso)) return '—';
  const [y, m, d] = iso.split('-');
  return `${d}/${m}/${y}`;
}

/** Solid bar colors of the PDF timeline (light print), like the screen: health while open, status once closed. */
const BAR_COLOR: Record<string, string> = {
  on_track: '#12b886',
  at_risk: '#fd7e14',
  delayed: '#e03131',
  finished: '#2f9e44',
  cancelled: '#495057',
};

function barColor(r: PortfolioExportRow): string {
  if (r.status === 'finished' || r.status === 'cancelled') return BAR_COLOR[r.status];
  return BAR_COLOR[r.health] ?? '#868e96';
}

/** Legend of the timeline (PDF and the Excel "Cronograma" sheet): label and bar color. */
export const PORTFOLIO_GANTT_LEGEND: { label: string; color: string }[] = [
  { label: PROJECT_HEALTH_LABELS.on_track, color: BAR_COLOR.on_track },
  { label: PROJECT_HEALTH_LABELS.at_risk, color: BAR_COLOR.at_risk },
  { label: PROJECT_HEALTH_LABELS.delayed, color: BAR_COLOR.delayed },
  { label: PROJECT_STATUS_LABELS.finished, color: BAR_COLOR.finished },
  { label: PROJECT_STATUS_LABELS.cancelled, color: BAR_COLOR.cancelled },
];

/** Label that colors a row's bar: the health while open, the status once closed (same as the screen). */
export function portfolioGanttStatus(r: PortfolioExportRow): string {
  if (r.status === 'finished' || r.status === 'cancelled') return r.statusLabel;
  return r.health === 'closed' ? PROJECT_HEALTH_LABELS.on_track : r.healthLabel;
}

const MONTHS = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];

/** Timeline of the PDF: plain HTML rows (they break across pages cleanly), months as columns. */
function ganttHtml(model: PortfolioExportModel, accent: string): string {
  const rows = model.groups.flatMap((g) => g.rows);
  if (rows.length === 0) return '';
  let from = rows.reduce((m, r) => (r.startDate < m ? r.startDate : m), model.today);
  let to = rows.reduce((m, r) => {
    const end = r.actualEndDate && r.actualEndDate > r.plannedEndDate ? r.actualEndDate : r.plannedEndDate;
    return end > m ? end : m;
  }, model.today);
  from = `${from.slice(0, 7)}-01`;
  const [ty, tm] = to.split('-').map(Number);
  to = new Date(Date.UTC(ty, tm, 0)).toISOString().slice(0, 10);
  const span = Math.max(1, diasEntre(from, to) + 1);
  const pct = (iso: string) => (Math.min(Math.max(diasEntre(from, iso), 0), span) / span) * 100;

  const months: { label: string; left: number; width: number }[] = [];
  let cur = from;
  while (cur <= to) {
    const [y, m] = cur.split('-').map(Number);
    const next = new Date(Date.UTC(y, m, 1)).toISOString().slice(0, 10);
    const left = pct(cur);
    const width = pct(next > to ? to : next) - left + (next > to ? (1 / span) * 100 : 0);
    months.push({ label: `${MONTHS[m - 1]}${m === 1 || months.length === 0 ? ` ${y}` : ''}`, left, width });
    cur = next;
  }
  const xToday = pct(model.today);

  const head = `<div class="g-row g-head"><div class="g-label">Proyecto</div><div class="g-track">${months
    .map((m) => `<div class="g-month" style="left:${m.left.toFixed(3)}%;width:${m.width.toFixed(3)}%">${esc(m.label)}</div>`)
    .join('')}</div></div>`;
  const grid = months.map((m) => `<div class="g-grid" style="left:${m.left.toFixed(3)}%"></div>`).join('');
  const todayLine = `<div class="g-today" style="left:${xToday.toFixed(3)}%"></div>`;

  const body = model.groups
    .map((g) => {
      const items = g.rows
        .map((r) => {
          const left = pct(r.startDate);
          const width = Math.max(0.6, pct(r.plannedEndDate) - left + (1 / span) * 100);
          const color = barColor(r);
          const overrun =
            r.delayDays > 0
              ? `<div class="g-overrun" style="left:${(pct(r.plannedEndDate) + (1 / span) * 100).toFixed(3)}%;width:${Math.max(0, xToday - pct(r.plannedEndDate) - (1 / span) * 100).toFixed(3)}%"></div>`
              : '';
          const real = r.actualEndDate ? `<div class="g-real" style="left:${pct(r.actualEndDate).toFixed(3)}%"></div>` : '';
          return `<div class="g-row"><div class="g-label"><span class="g-name">${esc(r.project)}</span><span class="g-sub">${esc(
            [r.priority ? r.priorityLabel : '', r.responsibles, r.statusLabel].filter(Boolean).join(' · ')
          )}</span></div><div class="g-track">${grid}${todayLine}<div class="g-bar${r.datesSuggested ? ' g-suggested' : ''}" style="left:${left.toFixed(3)}%;width:${width.toFixed(
            3
          )}%;border-color:${color};background:${color}33"><div class="g-fill" style="width:${r.progress}%;background:${color}"></div><span class="g-pct">${r.progress} %</span></div>${overrun}${real}</div></div>`;
        })
        .join('');
      return `<div class="g-group"><div class="g-row g-company"><div class="g-label">${esc(g.company)} · ${g.rows.length}</div><div class="g-track" style="border-color:${accent}"></div></div>${items}</div>`;
    })
    .join('');

  return `<section class="gantt"><h2>Línea de tiempo</h2>${head}${body}
<p class="legend"><span style="background:${BAR_COLOR.on_track}"></span>Al día <span style="background:${BAR_COLOR.at_risk}"></span>En riesgo <span style="background:${BAR_COLOR.delayed}"></span>Atrasado <span style="background:${BAR_COLOR.finished}"></span>Finalizado <span style="background:${BAR_COLOR.cancelled}"></span>Cancelado <span class="lg-today"></span>Hoy <span class="lg-overrun"></span>Atraso</p></section>`;
}

function tableHtml(model: PortfolioExportModel, accent: string): string {
  const head = `<tr><th>Proyecto</th><th>Prioridad</th><th>Empresa</th><th>Responsable</th><th>Estado</th><th>Inicio</th><th>Fin planeado</th><th>Fin real</th><th class="num">Avance</th><th>Salud / atraso</th></tr>`;
  const body = model.groups
    .map(
      (g) =>
        `<tr class="grp"><td colspan="10" style="border-left:3px solid ${accent}">${esc(g.company)} · ${g.rows.length} ${g.rows.length === 1 ? 'proyecto' : 'proyectos'}</td></tr>` +
        g.rows
          .map(
            (r) =>
              `<tr><td>${esc(r.project)}${r.datesSuggested ? ' <span class="muted">(fechas sugeridas)</span>' : ''}</td><td class="nw"><span class="prio prio-${r.priority ?? 'none'}">${esc(
                r.priorityLabel
              )}</span></td><td>${esc(r.company)}</td><td>${esc(r.responsibles || '—')}</td><td>${esc(
                r.statusLabel
              )}</td><td class="nw">${latinDate(r.startDate)}</td><td class="nw">${latinDate(r.plannedEndDate)}</td><td class="nw">${latinDate(r.actualEndDate)}</td><td class="num">${r.progress} %</td><td>${esc(
                r.healthLabel
              )}${r.delayDays > 0 ? ` · ${r.delayDays} ${r.delayDays === 1 ? 'día' : 'días'}` : ''}</td></tr>`
          )
          .join('')
    )
    .join('');
  return `<table class="tbl"><thead>${head}</thead><tbody>${body}</tbody></table>`;
}

/**
 * Printable HTML (A4 landscape) for lib/sgc/pdf/render htmlToPdf (Chrome headless without JavaScript
 * and without network: the logo comes as a data URI). `logo` = data URI or null (name only).
 */
export function portfolioPdfHtml(model: PortfolioExportModel, logo: string | null): string {
  const t = model.brand.theme;
  const accent = t.primary.light;
  const accent2 = t.secondary.light;
  const font = t.font ?? `'Source Sans 3', 'Segoe UI', Calibri, Arial, sans-serif`;
  const titleFont = t.font ?? `'DM Sans', 'Segoe UI', Arial, sans-serif`;
  const brandLabel = model.brand.companyName && model.brand.official ? t.label : brandText('Group Shared Services');
  const generated = new Intl.DateTimeFormat('es-CO', { timeZone: 'America/Bogota', hour: '2-digit', minute: '2-digit', hour12: false }).format(model.generatedAt);
  const empty = model.total === 0 ? '<p class="muted">No hay proyectos con estos filtros.</p>' : '';
  return `<!doctype html><html lang="es"><head><meta charset="utf-8"><title>${esc(model.title)}</title><style>
@page { size: A4 landscape; margin: 1.2cm 1.2cm 1.4cm; }
* { box-sizing: border-box; }
body { font-family: ${font}; font-size: 8.5pt; color: #0f1a2c; margin: 0; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
h1, h2 { font-family: ${titleFont}; margin: 0; }
header { display: flex; align-items: center; gap: 14px; padding-bottom: 8px; border-bottom: 3px solid ${accent}; margin-bottom: 10px; }
header img { height: 54px; width: auto; }
header .t { flex: 1; min-width: 0; }
header h1 { font-size: 17pt; color: ${accent}; }
header .brand { font-size: 9pt; color: ${accent2}; font-weight: 600; }
.meta { font-size: 8pt; color: #4a5568; margin: 2px 0 0; }
.filters { background: #f4f6fa; border-left: 3px solid ${accent2}; padding: 5px 8px; margin: 0 0 10px; font-size: 8pt; }
.kpis { display: flex; gap: 8px; margin-bottom: 10px; }
.kpi { flex: 1; border: 1px solid #dfe3ea; border-top: 3px solid ${accent}; border-radius: 4px; padding: 4px 8px; }
.kpi b { display: block; font-size: 13pt; color: ${accent}; font-family: ${titleFont}; }
.kpi small { display: block; font-size: 7pt; color: #718096; }
.tbl { width: 100%; border-collapse: collapse; }
.tbl th { background: ${accent}; color: #fff; text-align: left; font-weight: 600; padding: 4px 5px; font-size: 8pt; }
.tbl td { padding: 3px 5px; border-bottom: 1px solid #e3e7ee; vertical-align: top; }
.tbl tr { break-inside: avoid; }
.tbl tr.grp td { background: #eef2f8; font-weight: 700; color: ${accent}; }
.tbl thead { display: table-header-group; }
.num { text-align: right; white-space: nowrap; }
.prio { display: inline-block; padding: 0 5px; border-radius: 3px; font-weight: 600; font-size: 7.5pt; }
.prio-critical { background: #ffe3e3; color: #c92a2a; }
.prio-high { background: #ffe8cc; color: #d9480f; }
.prio-medium { background: #fff3bf; color: #946800; }
.prio-low { background: #f1f3f5; color: #495057; }
.prio-none { color: #868e96; font-weight: 400; }
.nw { white-space: nowrap; }
.muted { color: #718096; }
.gantt { break-before: page; }
.gantt h2 { font-size: 12pt; color: ${accent}; margin-bottom: 6px; }
.g-row { display: flex; min-height: 20px; border-bottom: 1px solid #edf0f5; break-inside: avoid; }
.g-label { width: 230px; flex: 0 0 230px; padding: 2px 6px 2px 0; overflow: hidden; }
.g-name { display: block; font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.g-sub { display: block; font-size: 7pt; color: #718096; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.g-track { position: relative; flex: 1; }
.g-head { min-height: 18px; border-bottom: 1px solid #cbd2dc; }
.g-head .g-label { font-weight: 700; color: #4a5568; }
.g-month { position: absolute; top: 2px; font-size: 7pt; color: #4a5568; padding-left: 3px; border-left: 1px solid #cbd2dc; white-space: nowrap; overflow: hidden; }
.g-company { background: #f4f6fa; min-height: 16px; }
.g-company .g-label { font-weight: 700; color: ${accent}; }
.g-grid { position: absolute; top: 0; bottom: 0; border-left: 1px solid #edf0f5; }
.g-today { position: absolute; top: 0; bottom: 0; border-left: 1.5px solid #e03131; z-index: 2; }
.g-bar { position: absolute; top: 50%; transform: translateY(-50%); height: 12px; border: 1px solid; border-radius: 3px; overflow: hidden; }
.g-suggested { border-style: dashed; }
.g-fill { position: absolute; left: 0; top: 0; bottom: 0; opacity: 0.9; }
.g-pct { position: relative; font-size: 6.5pt; font-weight: 700; padding-left: 3px; line-height: 10px; color: #0f1a2c; white-space: nowrap; }
.g-overrun { position: absolute; top: 50%; transform: translateY(-50%); height: 6px; background: repeating-linear-gradient(45deg, #e03131 0 3px, transparent 3px 6px); opacity: 0.75; }
.g-real { position: absolute; top: 3px; bottom: 3px; width: 2px; background: #0f1a2c; z-index: 3; }
.legend { font-size: 7.5pt; color: #4a5568; margin-top: 6px; }
.legend span { display: inline-block; width: 10px; height: 8px; border-radius: 2px; margin: 0 3px 0 10px; vertical-align: middle; }
.legend .lg-today { width: 2px; background: #e03131; }
.legend .lg-overrun { background: repeating-linear-gradient(45deg, #e03131 0 2px, transparent 2px 4px); }
footer { margin-top: 10px; font-size: 7pt; color: #718096; }
</style></head><body>
<header>${logo ? `<img src="${esc(logo)}" alt="">` : ''}<div class="t"><div class="brand">${esc(brandLabel)}</div><h1>${esc(model.title)}</h1>
<p class="meta">Corte: ${esc(fechaLargaIso(model.today))} · Generado a las ${esc(generated)} por ${esc(model.viewerEmail)} · ${model.total} ${model.total === 1 ? 'proyecto' : 'proyectos'}</p></div></header>
<div class="filters"><b>Filtros aplicados:</b> ${esc(model.filtersText)}</div>
${kpisHtml(model)}
${empty}${model.total > 0 ? tableHtml(model, accent) : ''}
${ganttHtml(model, accent)}
<footer>${brandName()} · Proyectos. Solo incluye los proyectos activos que esta persona puede ver.</footer>
</body></html>`;
}

function kpisHtml(model: PortfolioExportModel): string {
  const rows = model.groups.flatMap((g) => g.rows);
  const month = model.today.slice(0, 7);
  const k = [
    ['En curso', rows.filter((r) => r.status === 'in_progress').length, ''],
    ['Atrasados', rows.filter((r) => r.health === 'delayed').length, ''],
    ['En riesgo', rows.filter((r) => r.health === 'at_risk').length, ''],
    // Same card as the screen (2026-12-11): every finished project, with this month's count below.
    ['Finalizados', rows.filter((r) => r.status === 'finished').length, `${rows.filter((r) => r.status === 'finished' && r.actualEndDate?.slice(0, 7) === month).length} este mes`],
  ] as const;
  return `<div class="kpis">${k.map(([l, v, sub]) => `<div class="kpi"><b>${v}</b>${esc(l)}${sub ? `<small>${esc(sub)}</small>` : ''}</div>`).join('')}</div>`;
}

/** File name: portafolio-proyectos[-company]-YYYY-MM-DD.ext (ASCII only). */
export function portfolioFileName(model: PortfolioExportModel, ext: PortfolioExportFormat): string {
  const slug = (model.brand.companyName ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 40);
  return `portafolio-proyectos${slug ? `-${slug}` : ''}-${model.today}.${ext}`;
}
