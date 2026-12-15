import { describe, expect, it } from 'vitest';
import {
  buildPortfolioExportModel,
  describePortfolioFilters,
  exportRowOf,
  parsePortfolioExportRequest,
  pickPortfolioBrand,
  portfolioFileName,
  portfolioPdfHtml,
} from '../portfolio-export';
import { buildPortfolioWorkbook, PORTFOLIO_XLSX_COLUMNS } from '../portfolio-export-xlsx';
import { filterPortfolioProjects, groupPortfolioByCompany } from '../portfolio-view';
import { EMPTY_PORTFOLIO_FILTER } from '../schedule-rules';
import type { ProyectoResumenDto } from '../tipos';

const TODAY = '2026-12-10';

function project(o: { idProject: number; name: string; company: string; owner?: string; start?: string; end?: string; status?: 'in_progress' | 'finished' | 'planned' }): ProyectoResumenDto {
  return {
    idProject: o.idProject,
    name: o.name,
    description: null,
    company: { idCompany: o.company === 'GSS' ? 1 : 2, companyName: o.company },
    profile: { key: 'x', label: 'x' },
    myRole: 'owner',
    archived: false,
    agents: [],
    memberCount: 1,
    conversationCount: 0,
    linkCount: 0,
    fileCount: 0,
    taskCount: 0,
    updatedAt: '2026-12-01T00:00:00.000Z',
    responsibles: o.owner ? [{ id: o.owner, name: `Persona ${o.owner}`, avatarUrl: null }] : [],
    schedule: {
      startDate: o.start ?? '2026-11-01',
      plannedEndDate: o.end ?? '2026-12-31',
      actualEndDate: null,
      status: o.status ?? 'in_progress',
      progress: 40,
      computedProgress: null,
      progressOverride: null,
      health: (o.end ?? '2026-12-31') < TODAY ? 'delayed' : 'on_track',
      datesSuggested: false,
      today: TODAY,
    },
  };
}

const projects = [
  project({ idProject: 1, name: 'Zeta <script>', company: 'GSS', owner: 'u1', start: '2026-10-01' }),
  project({ idProject: 2, name: 'Alfa', company: 'ONELATAMPHARMA', owner: 'u2', end: '2026-12-01' }),
  project({ idProject: 3, name: 'Beta', company: 'GSS', owner: 'u2', start: '2026-09-01' }),
];

describe('portfolio view', () => {
  it('filters by responsible and search like the screen', () => {
    expect(filterPortfolioProjects(projects, { ...EMPTY_PORTFOLIO_FILTER, responsibleIds: ['u2'] }, '', true).map((p) => p.idProject)).toEqual([2, 3]);
    expect(filterPortfolioProjects(projects, EMPTY_PORTFOLIO_FILTER, 'alfa', true).map((p) => p.idProject)).toEqual([2]);
    // Portfolio filters only apply when the portfolio is on.
    expect(filterPortfolioProjects(projects, { ...EMPTY_PORTFOLIO_FILTER, responsibleIds: ['u2'] }, '', false)).toHaveLength(3);
  });

  it('groups by company A-Z and by start date inside', () => {
    const g = groupPortfolioByCompany(projects);
    expect(g.map((x) => x.company)).toEqual(['GSS', 'ONELATAMPHARMA']);
    expect(g[0].items.map((i) => i.project.idProject)).toEqual([3, 1]);
  });
});

describe('portfolio export', () => {
  it('parses the request defensively', () => {
    const r = parsePortfolioExportRequest('pdf', { filter: { statuses: ['in_progress', 'x'], companyId: '2', responsibleIds: ['u1', 5], from: 'bad' }, search: 'a' });
    expect(r).toEqual({ format: 'pdf', search: 'a', sort: 'priority', filter: { statuses: ['in_progress'], healths: [], companyId: 2, responsibleIds: ['u1'], from: null, to: null, priorities: [] } });
    expect(parsePortfolioExportRequest('exe', null).format).toBe('xlsx');
    expect(parsePortfolioExportRequest('xlsx', { filter: { companyId: null } }).filter.companyId).toBeNull();
  });

  it('uses GSS for several companies and the company brand for one', () => {
    expect(pickPortfolioBrand(['GSS', 'ONELATAMPHARMA']).theme.key).toBe('gss');
    const olp = pickPortfolioBrand(['ONELATAMPHARMA']);
    expect(olp.theme.key).toBe('olp');
    expect(olp.official).toBe(true);
    const kelab = pickPortfolioBrand(['KELAB']);
    expect(kelab.theme.key).toBe('kelab');
    expect(kelab.official).toBe(false);
    expect(pickPortfolioBrand(['UNKNOWN SA']).theme.key).toBe('gss');
  });

  it('computes the delay of an open project past its planned end', () => {
    expect(exportRowOf(projects[1], TODAY)?.delayDays).toBe(9);
    expect(exportRowOf(projects[0], TODAY)?.delayDays).toBe(0);
  });

  it('describes the filters in plain Spanish', () => {
    const text = describePortfolioFilters(
      { filter: { ...EMPTY_PORTFOLIO_FILTER, statuses: ['in_progress'], responsibleIds: ['u1'] }, search: '' },
      { companies: new Map(), people: new Map([['u1', 'Ana']]) }
    );
    expect(text).toBe('Estado: En curso · Responsable: Ana');
    expect(describePortfolioFilters({ filter: EMPTY_PORTFOLIO_FILTER, search: '' }, { companies: new Map(), people: new Map() })).toMatch(/Sin filtros/);
  });

  it('builds escaped HTML with the table and the timeline, and a workbook', async () => {
    const model = buildPortfolioExportModel(projects, { today: TODAY, generatedAt: new Date('2026-12-10T15:00:00Z'), viewerEmail: 'a@b.co', filtersText: 'Sin filtros', companyFilterName: null });
    expect(model.total).toBe(3);
    const html = portfolioPdfHtml(model, null);
    expect(html).toContain('Zeta &lt;script&gt;');
    expect(html).not.toContain('<script>');
    expect(html).toContain('Línea de tiempo');
    expect(html).toContain('size: A4 landscape');
    expect(portfolioFileName(model, 'pdf')).toBe('portafolio-proyectos-2026-12-10.pdf');

    const one = buildPortfolioExportModel([projects[1]], { today: TODAY, generatedAt: new Date(), viewerEmail: 'a@b.co', filtersText: 'x', companyFilterName: 'ONELATAMPHARMA' });
    expect(one.brand.theme.key).toBe('olp');
    expect(portfolioFileName(one, 'xlsx')).toBe('portafolio-proyectos-onelatampharma-2026-12-10.xlsx');

    const buf = await buildPortfolioWorkbook(model, null);
    const ExcelJS = (await import('exceljs')).default;
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buf as unknown as ArrayBuffer);
    const ws = wb.getWorksheet('Portafolio')!;
    expect(ws.getRow(6).getCell(1).value).toBe('Proyecto');
    expect(ws.getRow(7).getCell(1).value).toBe('Beta');
    expect(ws.getRow(6).getCell(2).value).toBe('Prioridad');
    expect(ws.getRow(7).getCell(2).value).toBe('Sin prioridad');
    expect(ws.getRow(7).getCell(7).value).toBeInstanceOf(Date);
    expect(ws.getRow(9).getCell(11).value).toBe(9);
  });

  it('shows every finished project in the KPI, with this month below, like the screen (2026-12-11)', () => {
    const done = (id: number, end: string) => {
      const p = project({ idProject: id, name: `F${id}`, company: 'GSS', status: 'finished', start: '2026-02-01', end });
      return { ...p, schedule: { ...p.schedule!, actualEndDate: end, health: 'closed' as const } };
    };
    const model = buildPortfolioExportModel([...projects, done(10, '2026-03-15'), done(11, '2026-12-04')], {
      today: TODAY,
      generatedAt: new Date('2026-12-10T15:00:00Z'),
      viewerEmail: 'a@b.co',
      filtersText: 'Sin filtros',
      companyFilterName: null,
    });
    const html = portfolioPdfHtml(model, null);
    expect(html).toContain('<div class="kpi"><b>2</b>Finalizados<small>1 este mes</small></div>');
    expect(html).not.toContain('Finalizados este mes');
  });

  it('has the Prioridad column in PDF and Excel, colored, and sorts by priority inside each company (2026-12-11)', async () => {
    const withPriority = (p: ProyectoResumenDto, priority: 'critical' | 'high' | 'medium' | 'low' | null) => ({ ...p, schedule: { ...p.schedule!, priority } });
    const list = [
      withPriority(projects[0], 'low'), // Zeta, GSS
      withPriority(projects[2], null), // Beta, GSS
      withPriority(project({ idProject: 4, name: 'Gamma', company: 'GSS' }), 'critical'),
      withPriority(projects[1], 'high'), // Alfa, OLP
    ];
    const model = buildPortfolioExportModel(list, { today: TODAY, generatedAt: new Date('2026-12-10T15:00:00Z'), viewerEmail: 'a@b.co', filtersText: 'x', companyFilterName: null });
    expect(model.groups.map((g) => g.company)).toEqual(['GSS', 'ONELATAMPHARMA']);
    expect(model.groups[0].rows.map((r) => [r.project, r.priorityLabel])).toEqual([
      ['Gamma', 'Crítica'],
      ['Zeta <script>', 'Baja'],
      ['Beta', 'Sin prioridad'],
    ]);

    const html = portfolioPdfHtml(model, null);
    expect(html).toContain('<th>Proyecto</th><th>Prioridad</th><th>Empresa</th>');
    expect(html).toContain('<span class="prio prio-critical">Crítica</span>');
    expect(html).toContain('<span class="prio prio-none">Sin prioridad</span>');
    expect(html).toContain('colspan="10"');

    expect(PORTFOLIO_XLSX_COLUMNS.map((c) => c.header)).toEqual([
      'Proyecto',
      'Prioridad',
      'Empresa',
      'Responsable',
      'Estado',
      'Salud',
      'Inicio',
      'Fin planeado',
      'Fin real',
      'Avance',
      'Días de atraso',
      'Fechas sugeridas',
    ]);
    const ExcelJS = (await import('exceljs')).default;
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load((await buildPortfolioWorkbook(model, null)) as unknown as ArrayBuffer);
    const ws = wb.getWorksheet('Portafolio')!;
    expect([7, 8, 9, 10].map((r) => ws.getRow(r).getCell(2).value)).toEqual(['Crítica', 'Baja', 'Sin prioridad', 'Alta']);
    expect(ws.getRow(7).getCell(2).font?.bold).toBe(true);
    expect(ws.getRow(7).getCell(10).value).toBe(0.4);
  });

  it('keeps the screen order in the export (Nombre) and tells it with the filters', () => {
    const model = buildPortfolioExportModel(projects, { today: TODAY, generatedAt: new Date(), viewerEmail: 'a@b.co', filtersText: 'x', companyFilterName: null, sort: 'name' });
    expect(model.groups[0].rows.map((r) => r.project)).toEqual(['Beta', 'Zeta <script>']);
    const r = parsePortfolioExportRequest('xlsx', { sort: 'name', filter: { priorities: ['critical', 'none', 'bogus', 'critical'] } });
    expect(r.sort).toBe('name');
    expect(r.filter.priorities).toEqual(['critical', 'none']);
    expect(parsePortfolioExportRequest('xlsx', { sort: 'drop table' }).sort).toBe('priority');
    expect(describePortfolioFilters({ ...r, search: '' }, { companies: new Map(), people: new Map() })).toBe('Prioridad: Crítica, Sin prioridad · Orden: Nombre');
  });
});
