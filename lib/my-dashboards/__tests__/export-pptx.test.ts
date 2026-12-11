import { describe, expect, it } from 'vitest';
import JSZip from 'jszip';
import { buildDeckModel, DECK_LIMITS, renderDeck } from '../export-pptx';
import { queryPage, type MyDashboardsDeps } from '../service';
import { DASHBOARD_THEMES } from '../themes';
import type { ResolvedBlock } from '../interactive';
import type { AuditEvent } from '../resolve';
import type { StoredPage } from '../db';
import type { Viewer } from '../types';

/** PowerPoint export of the current view (2026-12-10, conv 6 msg 1761). */

const meta = { viewerEmail: 'neider@onelatampharma.com', filtersText: 'Zona: Caribe', generatedAt: new Date('2026-12-10T15:00:00Z'), themeLabel: 'One Latam Pharma' };

function block(id: number, rest: Partial<ResolvedBlock>): ResolvedBlock {
  return { id, view: 'table', source: 'olp_sales_summary', applied: [], ignored: [], truncated: false, ...rest } as ResolvedBlock;
}

const rows = Array.from({ length: 40 }, (_, i) => [`Cliente ${i + 1}`, `$ ${(i + 1) * 1000}`]);
const blocks: ResolvedBlock[] = [
  block(0, { view: 'stat', title: 'Venta neta', leaf: { kind: 'stat', label: 'Venta neta', value: '$ 5.431.218.428', hint: '6 meses' } }),
  block(1, { view: 'stat', title: 'Documentos', leaf: { kind: 'stat', label: 'Documentos', value: '859' } }),
  block(2, {
    view: 'chart',
    title: 'Venta por zona',
    leaf: { kind: 'chart', chartType: 'barH', labels: Array.from({ length: 30 }, (_, i) => `Z${i}`), series: [{ name: 'Venta', values: Array.from({ length: 30 }, (_, i) => i * 10) }], format: { currency: true } },
  }),
  block(3, { view: 'chart', title: 'Avance', leaf: { kind: 'chart', chartType: 'gauge', labels: ['Meta'], series: [{ name: 'Venta', values: [70] }], target: 100 } }),
  block(4, { view: 'table', title: 'Clientes', truncated: true, leaf: { kind: 'table', columns: ['Cliente', 'Venta'], rows, hiddenRows: 0 } }),
  block(6, { view: 'chart', title: 'Apiladas', leaf: { kind: 'chart', chartType: 'stackedH', labels: ['Compras', 'Pagos'], series: [{ name: 'Vencida', values: [1, 2] }, { name: 'A tiempo', values: [3, 4] }] } }),
  block(7, {
    view: 'chart',
    title: 'Calor',
    leaf: { kind: 'chart', chartType: 'heatmap', labels: ['Sem 49 · 30 nov', 'Sem 50 · 7 dic'], series: [{ name: 'Compras', values: [1, 2] }, { name: 'Pagos', values: [0, 5] }] },
  }),
  block(5, { view: 'chart', title: 'Costos', leaf: { kind: 'notice', tone: 'warning', title: 'Sin permiso', text: 'No tiene permiso para ver este origen de datos.' } }),
];

describe('deck model', () => {
  const model = buildDeckModel('Ventas OLP (piloto)', { blocks }, meta);

  it('title slide with filters, date and who exported', () => {
    expect(model.slides[0]).toMatchObject({ kind: 'title', title: 'Ventas OLP (piloto)', filters: 'Zona: Caribe', viewer: 'neider@onelatampharma.com', subtitle: 'One Latam Pharma' });
    expect((model.slides[0] as { generated: string }).generated).toContain('2026');
  });

  it('one KPI slide with every stat', () => {
    const kpis = model.slides.filter((s) => s.kind === 'kpis');
    expect(kpis).toHaveLength(1);
    expect(kpis[0]).toMatchObject({ items: [{ label: 'Venta neta', value: '$ 5.431.218.428', hint: '6 meses' }, { label: 'Documentos', value: '859' }] });
  });

  it('charts are native with capped categories; gauge becomes a table', () => {
    const chart = model.slides.find((s) => s.kind === 'chart' && s.title === 'Venta por zona');
    expect(chart).toMatchObject({ chart: 'barH', valueFormat: '"$" #,##0' });
    expect((chart as { labels: string[] }).labels).toHaveLength(DECK_LIMITS.chartLabels);
    expect((chart as { note?: string }).note).toContain('24 de 30');
    expect(model.slides.find((s) => s.title === 'Avance')).toMatchObject({ kind: 'table' });
  });

  it('stackedH is a native horizontal stacked chart; heatmap is a table with one row per heatmap row', () => {
    expect(model.slides.find((s) => s.title === 'Apiladas')).toMatchObject({ kind: 'chart', chart: 'stackedH', labels: ['Compras', 'Pagos'] });
    expect(model.slides.find((s) => s.title === 'Calor')).toMatchObject({
      kind: 'table',
      columns: ['', 'Sem 49 · 30 nov', 'Sem 50 · 7 dic'],
      rows: [
        ['Compras', '1', '2'],
        ['Pagos', '0', '5'],
      ],
    });
  });

  it('tables are capped and point to Excel for the full detail', () => {
    const t = model.slides.find((s) => s.kind === 'table' && s.title === 'Clientes') as { rows: string[][]; note?: string };
    expect(t.rows).toHaveLength(DECK_LIMITS.tableRows);
    expect(t.note).toContain('Exportar a Excel');
  });

  it('blocks without permission carry no data, only a note', () => {
    expect(model.slides.some((s) => s.title === 'Costos')).toBe(false);
    const notes = model.slides[model.slides.length - 1] as { kind: string; lines: string[] };
    expect(notes.kind).toBe('notes');
    expect(notes.lines[0]).toBe('Costos: No tiene permiso para ver este origen de datos.');
  });

  it('rows in the deck are counted for the audit', () => {
    // 2 KPIs + 24 chart labels + 2 gauge rows + 15 table rows
    expect(model.rows).toBe(2 + 24 + 2 + 2 + 2 + 15);
  });
});

describe('rendered deck', () => {
  it('is a real .pptx with native charts and the brand font', async () => {
    const model = buildDeckModel('Ventas OLP (piloto)', { blocks }, meta);
    const buf = await renderDeck(model, DASHBOARD_THEMES.olp, null);
    const zip = await JSZip.loadAsync(buf);
    const files = Object.keys(zip.files);
    expect(files.filter((f) => /^ppt\/slides\/slide\d+\.xml$/.test(f)).length).toBe(model.slides.length);
    expect(files.some((f) => /^ppt\/charts\/chart\d+\.xml$/.test(f))).toBe(true);
    const slide2 = await zip.file('ppt/slides/slide2.xml')!.async('string');
    expect(slide2).toContain('Arial');
    expect(slide2).toContain('5.431.218.428');
  });
});

// ---------------------------------------------------------------------------
// Permissions and caps of the export (same gate as Excel)
// ---------------------------------------------------------------------------

const owner: Viewer = { userId: 'u-nico', email: 'nicolas.rivera@gsslatam.com', role: 'admin', companyIds: [8, 3] };
const stranger: Viewer = { userId: 'u-x', email: 'x@gsslatam.com', role: 'user', companyIds: [8] };
const spec = 'root = Stack([t])\nt = SourceTable("my_requests", {view: "list"}, "Detalle")';

function deps(over: Partial<MyDashboardsDeps> = {}) {
  const events: AuditEvent[] = [];
  const page = { id: 2, title: 'Ventas', ownerUserId: 'u-nico', status: 'active', authorAgentCode: null, spec, version: 1, updatedAt: '', theme: 'olp' } as StoredPage;
  const d = {
    hasMenuAccess: async () => true,
    getPage: async () => page,
    canViewPage: async (p: StoredPage, userId: string) => p.ownerUserId === userId,
    logEvent: async (e: AuditEvent) => void events.push(e),
    countRecentEvents: async () => 0,
    ...over,
  } as unknown as MyDashboardsDeps;
  return { d, events };
}

describe('export permission and caps', () => {
  it('someone without access to the page gets 403 and the attempt is audited', async () => {
    const { d, events } = deps();
    await expect(queryPage(d, stranger, 2, {}, 'export')).rejects.toMatchObject({ status: 403 });
    expect(events[0]).toMatchObject({ event: 'denied', detail: 'export page' });
  });

  it('more than 5 exports a minute (Excel and PowerPoint together) is refused with 429', async () => {
    const { d, events } = deps({ countRecentEvents: async (_u: string, ev: string[]) => (ev.includes('export') ? 5 : 0) });
    await expect(queryPage(d, owner, 2, {}, 'export')).rejects.toMatchObject({ status: 429 });
    expect(events[0]).toMatchObject({ event: 'rate_limited' });
  });

  it('without the menu subprocess nothing is exported', async () => {
    const { d } = deps({ hasMenuAccess: async () => false });
    await expect(queryPage(d, owner, 2, {}, 'export')).rejects.toMatchObject({ status: 403 });
  });

  it('a tampered state (unknown fields of the filter) is refused before any data access', async () => {
    const { d } = deps();
    await expect(queryPage(d, owner, 2, { filters: [{ dimension: 'Gross Profit;--', values: ['x'] }] }, 'export')).rejects.toMatchObject({ status: 400 });
  });
});
