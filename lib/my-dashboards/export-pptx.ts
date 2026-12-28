/**
 * PowerPoint export of the CURRENT view of a "Mis tableros" page (2026-12-10, Nicolás Rivera,
 * SynerLink conv 6 msg 1761), with the page's company brand theme (logo, colors, font).
 *
 * Two steps:
 *   1. buildDeckModel (pure, tested): turns the resolved blocks into slides. The blocks come from
 *      resolveInteractive in export mode, so they are already scoped to the viewer, filtered,
 *      capped by data_source.max_rows and without sensitive fields. Here the deck applies its own
 *      caps (rows per table slide, labels per chart) and lists the blocks without permission.
 *   2. renderDeck: draws the model with pptxgenjs. Charts are NATIVE PowerPoint charts (bar, line,
 *      area, pie, doughnut); funnel, gauge and heatmap become tables (no native equivalent).
 */
import type { ChatUiLeaf } from '../chat/openui/parse';
import { formatChartValue } from '../chat/openui/format';
import type { InteractiveResult, PivotView, ResolvedBlock } from './interactive';
import { isMissing, MISSING_TEXT } from './model';
import type { DashboardTheme } from './themes';
import { brandText } from '../brand/config';

export const DECK_LIMITS = {
  /** Rows of a table slide (the full detail goes to Excel). */
  tableRows: 15,
  /** Columns of a table slide. */
  tableColumns: 8,
  /** Categories of a chart slide. */
  chartLabels: 24,
  /** Series of a chart slide. */
  chartSeries: 6,
  /** KPI cards per slide. */
  kpisPerSlide: 6,
  /** Characters of a table cell. */
  cellChars: 60,
} as const;

export type NativeChartKind = 'bar' | 'barH' | 'stacked' | 'stackedH' | 'line' | 'area' | 'pie' | 'doughnut' | 'combo';

export type DeckSlide =
  | { kind: 'title'; title: string; subtitle: string; filters: string; generated: string; viewer: string }
  | { kind: 'kpis'; title: string; items: Array<{ label: string; value: string; hint?: string }> }
  | {
      kind: 'chart';
      title: string;
      chart: NativeChartKind;
      labels: string[];
      series: Array<{ name: string; values: number[] }>;
      valueFormat: string;
      /** combo: number format of the line on the right axis. */
      rightFormat?: string;
      note?: string;
    }
  | { kind: 'table'; title: string; columns: string[]; rows: string[][]; note?: string }
  | { kind: 'notes'; title: string; lines: string[] };

export interface DeckModel {
  title: string;
  slides: DeckSlide[];
  /** Data rows placed in the deck (audit). */
  rows: number;
}

const NATIVE: Record<string, NativeChartKind | undefined> = {
  bar: 'bar',
  barH: 'barH',
  stacked: 'stacked',
  stackedH: 'stackedH',
  line: 'line',
  area: 'area',
  pie: 'pie',
  donut: 'doughnut',
  combo: 'combo',
  funnel: 'barH',
};

function clip(text: unknown): string {
  const s = String(text ?? '');
  return s.length > DECK_LIMITS.cellChars ? `${s.slice(0, DECK_LIMITS.cellChars - 1)}…` : s;
}

function blockTitle(block: ResolvedBlock, leaf?: ChatUiLeaf): string {
  if (block.title) return block.title;
  if (leaf?.kind === 'chart' && leaf.title) return leaf.title;
  if (leaf?.kind === 'table' && leaf.caption) return leaf.caption;
  return `Bloque ${block.id + 1}`;
}

function tableSlide(title: string, columns: string[], rows: string[][], totalRows: number, truncated: boolean): DeckSlide {
  const cols = columns.slice(0, DECK_LIMITS.tableColumns);
  const shown = rows.slice(0, DECK_LIMITS.tableRows).map((r) => r.slice(0, cols.length).map(clip));
  const notes: string[] = [];
  if (totalRows > shown.length || truncated) notes.push(`Muestra ${shown.length} de ${totalRows}${truncated ? '+' : ''} filas. El detalle completo está en Exportar a Excel.`);
  if (columns.length > cols.length) notes.push(`Muestra ${cols.length} de ${columns.length} columnas.`);
  return { kind: 'table', title, columns: cols.map(clip), rows: shown, ...(notes.length ? { note: notes.join(' ') } : {}) };
}

function pivotSlide(title: string, p: PivotView): DeckSlide {
  const columns = [p.rowLabel, ...p.columnKeys, 'Total'];
  const fmt = (n: number) => (isMissing(n) ? MISSING_TEXT : formatChartValue(n, p.format === 'money' ? { currency: true } : p.format === 'percent' ? { decimals: 1, unit: '%' } : p.agg === 'avg' || p.agg === 'median' ? { decimals: 1 } : undefined));
  const rows = p.rows.map((r) => [r.key, ...r.cells.map(fmt), fmt(r.total)]);
  rows.push(['Total', ...p.columnTotals.map(fmt), fmt(p.grandTotal)]);
  const slide = tableSlide(title, columns, rows, rows.length, p.hiddenRows > 0);
  return slide;
}

function chartFormatCode(leaf: Extract<ChatUiLeaf, { kind: 'chart' }>): string {
  if (leaf.format?.currency) return '"$" #,##0';
  const d = leaf.format?.decimals ?? 0;
  return d > 0 ? `#,##0.${'0'.repeat(d)}` : '#,##0';
}

/** Slide(s) of one chart leaf: native when PowerPoint has the kind, else a table of the values. */
function chartSlides(title: string, leaf: Extract<ChatUiLeaf, { kind: 'chart' }>): DeckSlide {
  const native = NATIVE[leaf.chartType];
  const labels = leaf.labels.slice(0, DECK_LIMITS.chartLabels);
  const series = leaf.series.slice(0, DECK_LIMITS.chartSeries).map((s) => ({ name: clip(s.name), values: labels.map((_, i) => Number(s.values[i] ?? 0)) }));
  const notes: string[] = [];
  if (native && series.some((s) => s.values.some(isMissing))) {
    // PowerPoint charts need numbers: a missing value is drawn as 0 and the note says so.
    for (const s of series) s.values = s.values.map((v) => (isMissing(v) ? 0 : v));
    notes.push('Los valores en 0 pueden ser pasos sin registro. El detalle está en Exportar a Excel.');
  }
  if (leaf.labels.length > labels.length) notes.push(`Muestra ${labels.length} de ${leaf.labels.length} categorías.`);
  if (leaf.series.length > series.length) notes.push(`Muestra ${series.length} de ${leaf.series.length} series.`);
  if (leaf.chartType === 'heatmap') {
    // Heatmap: one table row per heatmap row (series), the columns are the labels.
    const columns = ['', ...labels.map(clip)];
    const rows = leaf.series.map((s) => [clip(s.name), ...labels.map((_, i) => formatChartValue(Number(s.values[i] ?? 0), leaf.format))]);
    return tableSlide(title, columns, rows, rows.length, false);
  }
  if (!native) {
    // gauge: the values as a table.
    const columns = ['', ...series.map((s) => s.name)];
    const rows = labels.map((l, i) => [clip(l), ...series.map((s) => formatChartValue(s.values[i], leaf.format))]);
    if (leaf.chartType === 'gauge' && leaf.target !== undefined) rows.push(['Meta', formatChartValue(leaf.target, leaf.format)]);
    return tableSlide(title, columns, rows, rows.length, false);
  }
  return {
    kind: 'chart',
    title,
    chart: native,
    labels: labels.map(clip),
    series: native === 'pie' || native === 'doughnut' ? series.slice(0, 1) : series,
    valueFormat: chartFormatCode(leaf),
    ...(native === 'combo' ? { rightFormat: leaf.format?.rightUnit === '%' ? '0"%"' : chartFormatCode(leaf) } : {}),
    ...(notes.length ? { note: notes.join(' ') } : {}),
  };
}

/**
 * Deck of the current view. Blocks without data (no permission, error) carry no rows: they are
 * only named in the final notes slide, with their notice text.
 */
export function buildDeckModel(
  title: string,
  result: Pick<InteractiveResult, 'blocks'>,
  meta: { viewerEmail: string; filtersText: string; generatedAt: Date; themeLabel: string }
): DeckModel {
  const slides: DeckSlide[] = [];
  const generated = meta.generatedAt.toLocaleString('es-CO', { dateStyle: 'long', timeStyle: 'short', timeZone: 'America/Bogota' });
  slides.push({ kind: 'title', title, subtitle: meta.themeLabel, filters: meta.filtersText, generated, viewer: meta.viewerEmail });

  // Report pages (Section headings): every section keeps its own KPIs and slides, in page order,
  // and the slide titles carry the section. Pages without sections: all KPIs first (as before).
  const hasSections = result.blocks.some((b) => b.section);
  const groups: Array<{ section: string | undefined; blocks: typeof result.blocks }> = [];
  for (const block of result.blocks) {
    const key = hasSections ? block.section : undefined;
    const last = groups[groups.length - 1];
    if (last && last.section === key) last.blocks.push(block);
    else groups.push({ section: key, blocks: [block] });
  }
  const notes: string[] = [];
  let rows = 0;
  for (const group of groups) {
    const kpis: Array<{ label: string; value: string; hint?: string }> = [];
    const body: DeckSlide[] = [];
    for (const block of group.blocks) {
      const leaf = block.leaf;
      const own = blockTitle(block, leaf);
      const name = group.section && own.toLowerCase() !== group.section.toLowerCase() ? `${group.section} · ${own}` : own;
      if (block.insights?.length) {
        body.push({ kind: 'notes', title: name, lines: block.insights.map((l) => l.map((x) => x.text).join('').slice(0, 200)) });
        rows += block.insights.length;
        continue;
      }
      if (block.pivot) {
        const s = pivotSlide(name, block.pivot);
        if (s.kind === 'table') rows += s.rows.length;
        body.push(s);
        continue;
      }
      if (!leaf || leaf.kind === 'notice') {
        notes.push(`${name}: ${leaf?.kind === 'notice' ? leaf.text : 'sin datos'}`);
        continue;
      }
      if (leaf.kind === 'stat') {
        kpis.push({ label: clip(leaf.label), value: clip(leaf.value), ...(leaf.hint ? { hint: clip(leaf.hint) } : {}) });
        rows += 1;
        continue;
      }
      if (leaf.kind === 'chart') {
        const s = chartSlides(name, leaf);
        rows += s.kind === 'chart' ? s.labels.length : s.kind === 'table' ? s.rows.length : 0;
        body.push(s);
        continue;
      }
      if (leaf.kind === 'table') {
        const total = leaf.rows.length + (leaf.hiddenRows ?? 0);
        const s = tableSlide(name, leaf.columns, leaf.rows, total, block.truncated);
        if (s.kind === 'table') rows += s.rows.length;
        body.push(s);
      }
    }
    const kpiTitle = group.section ?? 'Indicadores';
    for (let i = 0; i < kpis.length; i += DECK_LIMITS.kpisPerSlide) {
      slides.push({ kind: 'kpis', title: kpis.length > DECK_LIMITS.kpisPerSlide ? `${kpiTitle} (${i / DECK_LIMITS.kpisPerSlide + 1})` : kpiTitle, items: kpis.slice(i, i + DECK_LIMITS.kpisPerSlide) });
    }
    slides.push(...body);
  }
  const footer = ['Datos consultados con los permisos de quien exporta. No incluye costos, márgenes ni datos personales.'];
  slides.push({ kind: 'notes', title: 'Notas', lines: [...notes, ...footer] });
  return { title, slides, rows };
}

// ---------------------------------------------------------------------------
// Rendering (pptxgenjs)
// ---------------------------------------------------------------------------

const hex = (c: string) => c.replace('#', '').toUpperCase();

/** Renders the deck with the brand theme. `logo` = PNG/JPEG bytes as a data URL, or null. */
export async function renderDeck(model: DeckModel, theme: DashboardTheme, logo: string | null): Promise<Buffer> {
  const { default: PptxGenJS } = await import('pptxgenjs');
  const pptx = new PptxGenJS();
  pptx.layout = 'LAYOUT_WIDE'; // 13.33 x 7.5 in
  pptx.author = brandText('SynerLink - Mis tableros');
  pptx.company = theme.label;
  pptx.title = model.title;
  const font = theme.officeFont;
  const brand = hex(theme.primary.light);
  const brand2 = hex(theme.secondary.light);
  const ink = '1F2937';
  const muted = '6B7280';
  const palette = theme.palette.light.map(hex);

  pptx.defineSlideMaster({
    title: 'BRAND',
    background: { color: 'FFFFFF' },
    objects: [
      { rect: { x: 0, y: 7.38, w: 13.33, h: 0.12, fill: { color: brand } } },
      { rect: { x: 6.67, y: 7.38, w: 6.66, h: 0.12, fill: { color: brand2 } } },
      ...(logo ? [{ image: { data: logo, x: 12.05, y: 0.22, w: 0.95, h: 0.62, sizing: { type: 'contain' as const, w: 0.95, h: 0.62 } } }] : []),
    ],
    slideNumber: { x: 12.6, y: 6.95, fontFace: font, fontSize: 9, color: muted },
  });

  const heading = (slide: ReturnType<typeof pptx.addSlide>, text: string) =>
    slide.addText(text, { x: 0.5, y: 0.3, w: 11.3, h: 0.6, fontFace: font, fontSize: 24, bold: true, color: brand });
  const note = (slide: ReturnType<typeof pptx.addSlide>, text?: string) => {
    if (text) slide.addText(text, { x: 0.5, y: 6.85, w: 11.5, h: 0.35, fontFace: font, fontSize: 10, italic: true, color: muted });
  };

  for (const s of model.slides) {
    if (s.kind === 'title') {
      const slide = pptx.addSlide();
      slide.background = { color: 'FFFFFF' };
      slide.addShape(pptx.ShapeType.rect, { x: 0, y: 0, w: 0.35, h: 7.5, fill: { color: brand } });
      if (logo) slide.addImage({ data: logo, x: 0.9, y: 0.7, w: 2.2, h: 1.4, sizing: { type: 'contain', w: 2.2, h: 1.4 } });
      slide.addText(s.title, { x: 0.9, y: 2.5, w: 11.5, h: 1.2, fontFace: font, fontSize: 40, bold: true, color: brand });
      slide.addText(s.subtitle, { x: 0.9, y: 3.7, w: 11.5, h: 0.5, fontFace: font, fontSize: 18, color: brand2 });
      slide.addText(
        [
          { text: `Filtros: ${s.filters}`, options: { breakLine: true } },
          { text: `Fecha: ${s.generated}`, options: { breakLine: true } },
          { text: `Exportado por: ${s.viewer}` },
        ],
        { x: 0.9, y: 4.6, w: 11.5, h: 1.4, fontFace: font, fontSize: 14, color: ink, valign: 'top' }
      );
      continue;
    }
    const slide = pptx.addSlide({ masterName: 'BRAND' });
    heading(slide, s.title);
    if (s.kind === 'kpis') {
      const cols = Math.min(3, s.items.length);
      const w = (12.3 - (cols - 1) * 0.3) / cols;
      s.items.forEach((k, i) => {
        const x = 0.5 + (i % cols) * (w + 0.3);
        const y = 1.3 + Math.floor(i / cols) * 2.6;
        slide.addShape(pptx.ShapeType.rect, { x, y, w, h: 2.3, fill: { color: 'F7F8FA' }, line: { color: 'E5E7EB', width: 1 } });
        slide.addShape(pptx.ShapeType.rect, { x, y, w, h: 0.08, fill: { color: brand } });
        slide.addText(k.label.toUpperCase(), { x: x + 0.25, y: y + 0.25, w: w - 0.5, h: 0.4, fontFace: font, fontSize: 12, bold: true, color: muted });
        slide.addText(k.value, { x: x + 0.25, y: y + 0.75, w: w - 0.5, h: 0.9, fontFace: font, fontSize: 30, bold: true, color: brand, fit: 'shrink' });
        if (k.hint) slide.addText(k.hint, { x: x + 0.25, y: y + 1.65, w: w - 0.5, h: 0.4, fontFace: font, fontSize: 11, color: muted });
      });
      continue;
    }
    if (s.kind === 'chart' && s.chart === 'combo' && s.series.length >= 2) {
      // Bars plus the LAST series as a line on a secondary axis (Pareto: % and cumulative %).
      const bars = s.series.slice(0, -1).map((ser) => ({ name: ser.name, labels: s.labels, values: ser.values }));
      const last = s.series[s.series.length - 1];
      const axis = { valAxisLabelFontFace: font, valAxisLabelFontSize: 10 };
      slide.addChart(
        [
          { type: pptx.ChartType.bar, data: bars, options: { barDir: 'col', barGrouping: 'clustered', chartColors: palette.slice(0, Math.max(1, bars.length)) } },
          { type: pptx.ChartType.line, data: [{ name: last.name, labels: s.labels, values: last.values }], options: { secondaryValAxis: true, secondaryCatAxis: true, chartColors: [palette[1] ?? palette[0]], lineSize: 2 } },
        ] as never,
        {
          x: 0.5,
          y: 1.1,
          w: 12.3,
          h: 5.6,
          showLegend: true,
          legendPos: 'b',
          legendFontFace: font,
          catAxisLabelFontFace: font,
          catAxisLabelFontSize: 10,
          valAxes: [{ ...axis, valAxisLabelFormatCode: s.valueFormat }, { ...axis, valAxisLabelFormatCode: s.rightFormat ?? s.valueFormat, valGridLine: { style: 'none' } }],
          catAxes: [{ catAxisLabelFontFace: font }, { catAxisHidden: true }],
        } as never
      );
      note(slide, s.note);
      continue;
    }
    if (s.kind === 'chart') {
      const data = s.series.map((ser) => ({ name: ser.name, labels: s.labels, values: ser.values }));
      const type =
        s.chart === 'line' ? pptx.ChartType.line : s.chart === 'area' ? pptx.ChartType.area : s.chart === 'pie' ? pptx.ChartType.pie : s.chart === 'doughnut' ? pptx.ChartType.doughnut : pptx.ChartType.bar;
      const round = s.chart === 'pie' || s.chart === 'doughnut';
      slide.addChart(type, data, {
        x: 0.5,
        y: 1.1,
        w: 12.3,
        h: 5.6,
        chartColors: round ? palette.slice(0, Math.max(1, s.labels.length)) : palette.slice(0, Math.max(1, s.series.length)),
        barDir: s.chart === 'barH' || s.chart === 'stackedH' ? 'bar' : 'col',
        barGrouping: s.chart === 'stacked' || s.chart === 'stackedH' ? 'stacked' : 'clustered',
        holeSize: s.chart === 'doughnut' ? 55 : undefined,
        showLegend: round || s.series.length > 1,
        legendPos: 'b',
        legendFontFace: font,
        catAxisLabelFontFace: font,
        valAxisLabelFontFace: font,
        catAxisLabelFontSize: 11,
        valAxisLabelFontSize: 10,
        valAxisLabelFormatCode: s.valueFormat,
        dataLabelFormatCode: round ? '0%' : s.valueFormat,
        showValue: round ? false : s.labels.length <= 12 && s.series.length === 1,
        showPercent: round,
        dataLabelFontFace: font,
        dataLabelFontSize: 9,
        lineSize: 2,
      });
      note(slide, s.note);
      continue;
    }
    if (s.kind === 'table') {
      const header = s.columns.map((c) => ({ text: c, options: { bold: true, color: 'FFFFFF', fill: { color: brand } } }));
      const body = s.rows.map((r, i) => r.map((c) => ({ text: c, options: { fill: { color: i % 2 ? 'F7F8FA' : 'FFFFFF' } } })));
      slide.addTable([header, ...body], {
        x: 0.5,
        y: 1.1,
        w: 12.3,
        fontFace: font,
        fontSize: s.rows.length > 10 ? 10 : 12,
        color: ink,
        border: { type: 'solid', pt: 0.5, color: 'E5E7EB' },
        autoPage: false,
      });
      note(slide, s.note);
      continue;
    }
    // notes
    slide.addText(
      s.lines.map((l, i) => ({ text: l, options: { bullet: true, breakLine: i < s.lines.length - 1 } })),
      { x: 0.5, y: 1.2, w: 12.3, h: 5.4, fontFace: font, fontSize: 14, color: ink, valign: 'top' }
    );
  }
  const out = (await pptx.write({ outputType: 'nodebuffer' })) as Buffer | Uint8Array;
  return Buffer.from(out);
}
