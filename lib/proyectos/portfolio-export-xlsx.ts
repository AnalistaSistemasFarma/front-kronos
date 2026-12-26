/**
 * Projects portfolio export to Excel (2026-12-10). Same columns and grouping as the PDF
 * (lib/proyectos/portfolio-export.ts): a branded title block, a header row in the brand color, one
 * row per project sorted by company, real date cells (dd/mm/yyyy) and an auto filter.
 * A second sheet, "Cronograma", draws the timeline as a Gantt (lib/proyectos/gantt-sheet-xlsx.ts).
 * ExcelJS is already a dependency (lib/my-dashboards/export-xlsx.ts); server side only.
 */
import { PORTFOLIO_GANTT_LEGEND, portfolioGanttStatus, type PortfolioExportModel } from './portfolio-export';
import { fechaLargaIso } from './cronograma-rules';
import { addGanttSheet, argb, dateCell, type GanttSheetRow } from './gantt-sheet-xlsx';
import type { ProjectPriority } from './priority-rules';
import { brandName, brandText } from '../brand/config';

/** Text color of the "Prioridad" cell (same hues as the screen badges). */
const PRIORITY_ARGB: Record<ProjectPriority, string> = { critical: 'FFC92A2A', high: 'FFD9480F', medium: 'FF946800', low: 'FF495057' };

export const PORTFOLIO_XLSX_COLUMNS: { header: string; width: number }[] = [
  { header: 'Proyecto', width: 42 },
  // Project priority (2026-12-11): critical, high, medium, low or none (Spanish labels in the cell).
  { header: 'Prioridad', width: 13 },
  { header: 'Empresa', width: 24 },
  { header: 'Responsable', width: 28 },
  { header: 'Estado', width: 13 },
  { header: 'Salud', width: 12 },
  { header: 'Inicio', width: 12 },
  { header: 'Fin planeado', width: 13 },
  { header: 'Fin real', width: 12 },
  { header: 'Avance', width: 9 },
  { header: 'Días de atraso', width: 14 },
  { header: 'Fechas sugeridas', width: 15 },
];

/** Rows of the "Cronograma" sheet: one group per company, one bar per project. */
export function portfolioGanttRows(model: PortfolioExportModel): GanttSheetRow[] {
  return model.groups.flatMap((g) => [
    { kind: 'group' as const, label: `${g.company} · ${g.rows.length}` },
    ...g.rows.map<GanttSheetRow>((row) => ({
      kind: 'item',
      label: row.project,
      responsible: row.responsibles,
      start: row.startDate,
      plannedEnd: row.plannedEndDate,
      // Closed: the real end. Open and past its planned end: the bar runs to the cut date (red tail).
      end: row.actualEndDate ?? (row.delayDays > 0 ? model.today : row.plannedEndDate),
      statusLabel: portfolioGanttStatus(row),
      progress: row.progress,
      delayDays: row.delayDays,
    })),
  ]);
}

export async function buildPortfolioWorkbook(model: PortfolioExportModel, logoPng: Buffer | null): Promise<Buffer> {
  const ExcelJS = (await import('exceljs')).default;
  const wb = new ExcelJS.Workbook();
  wb.creator = brandName();
  wb.created = model.generatedAt;
  const theme = model.brand.theme;
  const accent = argb(theme.primary.light);
  const accent2 = argb(theme.secondary.light);
  const font = theme.officeFont;

  const ws = wb.addWorksheet('Portafolio', { views: [{ state: 'frozen', ySplit: 6 }], pageSetup: { orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 0, paperSize: 9 } });
  ws.columns = PORTFOLIO_XLSX_COLUMNS.map((c) => ({ width: c.width }));

  // Title block (rows 1-4); the logo sits on the right of it.
  const brandLabel = model.brand.companyName && model.brand.official ? theme.label : brandText('Group Shared Services');
  ws.getCell('A1').value = brandLabel;
  ws.getCell('A1').font = { name: font, size: 10, bold: true, color: { argb: accent2 } };
  ws.getCell('A2').value = model.title;
  ws.getCell('A2').font = { name: font, size: 16, bold: true, color: { argb: accent } };
  ws.getCell('A3').value = `Corte: ${fechaLargaIso(model.today)} · Generado por ${model.viewerEmail} · ${model.total} ${model.total === 1 ? 'proyecto' : 'proyectos'}`;
  ws.getCell('A3').font = { name: font, size: 9, color: { argb: 'FF4A5568' } };
  ws.getCell('A4').value = `Filtros aplicados: ${model.filtersText}`;
  ws.getCell('A4').font = { name: font, size: 9, italic: true, color: { argb: 'FF4A5568' } };
  ws.getRow(2).height = 24;
  if (logoPng) {
    const id = wb.addImage({ buffer: logoPng as unknown as ArrayBuffer, extension: 'png' });
    ws.addImage(id, { tl: { col: PORTFOLIO_XLSX_COLUMNS.length - 2, row: 0 }, ext: { width: 70, height: 70 } });
  }

  // Header row (6) in the brand color.
  const header = ws.getRow(6);
  header.values = PORTFOLIO_XLSX_COLUMNS.map((c) => c.header);
  header.height = 20;
  header.eachCell((cell) => {
    cell.font = { name: font, bold: true, color: { argb: 'FFFFFFFF' } };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: accent } };
    cell.alignment = { vertical: 'middle' };
    cell.border = { bottom: { style: 'thin', color: { argb: accent2 } } };
  });

  let r = 7;
  for (const g of model.groups) {
    for (const row of g.rows) {
      const x = ws.getRow(r++);
      x.values = [
        row.project,
        row.priorityLabel,
        row.company,
        row.responsibles || '—',
        row.statusLabel,
        row.healthLabel,
        dateCell(row.startDate),
        dateCell(row.plannedEndDate),
        dateCell(row.actualEndDate),
        row.progress / 100,
        row.delayDays,
        row.datesSuggested ? 'Sí' : 'No',
      ];
      x.font = { name: font, size: 10 };
      for (const c of [7, 8, 9]) x.getCell(c).numFmt = 'dd/mm/yyyy';
      x.getCell(10).numFmt = '0%';
      x.getCell(11).numFmt = '0';
      if (row.delayDays > 0) x.getCell(11).font = { name: font, size: 10, bold: true, color: { argb: 'FFE03131' } };
      if (row.priority) x.getCell(2).font = { name: font, size: 10, bold: true, color: { argb: PRIORITY_ARGB[row.priority] } };
    }
  }
  if (r > 7) ws.autoFilter = { from: { row: 6, column: 1 }, to: { row: r - 1, column: PORTFOLIO_XLSX_COLUMNS.length } };
  else ws.getCell('A7').value = 'No hay proyectos con estos filtros.';

  // Second sheet: the timeline drawn as a Gantt (one column per week, colored by conditional formatting).
  addGanttSheet(wb, {
    sheetName: 'Cronograma',
    title: `${model.title} · línea de tiempo`,
    brandLabel,
    today: model.today,
    accent: theme.primary.light,
    accent2: theme.secondary.light,
    font,
    legend: PORTFOLIO_GANTT_LEGEND,
    rows: portfolioGanttRows(model),
    nameHeader: 'Proyecto',
  });

  return Buffer.from(await wb.xlsx.writeBuffer());
}
