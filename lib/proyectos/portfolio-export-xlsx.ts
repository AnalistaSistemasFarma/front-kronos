/**
 * Projects portfolio export to Excel (2026-12-10). Same columns and grouping as the PDF
 * (lib/proyectos/portfolio-export.ts): a branded title block, a header row in the brand color, one
 * row per project sorted by company, real date cells (dd/mm/yyyy) and an auto filter.
 * ExcelJS is already a dependency (lib/my-dashboards/export-xlsx.ts); server side only.
 */
import type { PortfolioExportModel } from './portfolio-export';
import { fechaLargaIso } from './cronograma-rules';

const COLUMNS: { header: string; width: number }[] = [
  { header: 'Proyecto', width: 42 },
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

/** '#1a3c6e' -> 'FF1A3C6E' (ExcelJS ARGB). */
function argb(hex: string): string {
  return `FF${hex.replace('#', '').toUpperCase().padStart(6, '0').slice(0, 6)}`;
}

/** YYYY-MM-DD as a date cell (noon UTC, so no time zone moves it a day). */
function dateCell(iso: string | null): Date | null {
  return iso ? new Date(`${iso}T12:00:00.000Z`) : null;
}

export async function buildPortfolioWorkbook(model: PortfolioExportModel, logoPng: Buffer | null): Promise<Buffer> {
  const ExcelJS = (await import('exceljs')).default;
  const wb = new ExcelJS.Workbook();
  wb.creator = 'SynerLink';
  wb.created = model.generatedAt;
  const theme = model.brand.theme;
  const accent = argb(theme.primary.light);
  const accent2 = argb(theme.secondary.light);
  const font = theme.officeFont;

  const ws = wb.addWorksheet('Portafolio', { views: [{ state: 'frozen', ySplit: 6 }], pageSetup: { orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 0, paperSize: 9 } });
  ws.columns = COLUMNS.map((c) => ({ width: c.width }));

  // Title block (rows 1-4); the logo sits on the right of it.
  const brandLabel = model.brand.companyName && model.brand.official ? theme.label : 'Group Shared Services';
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
    ws.addImage(id, { tl: { col: COLUMNS.length - 2, row: 0 }, ext: { width: 70, height: 70 } });
  }

  // Header row (6) in the brand color.
  const header = ws.getRow(6);
  header.values = COLUMNS.map((c) => c.header);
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
      for (const c of [6, 7, 8]) x.getCell(c).numFmt = 'dd/mm/yyyy';
      x.getCell(9).numFmt = '0%';
      x.getCell(10).numFmt = '0';
      if (row.delayDays > 0) x.getCell(10).font = { name: font, size: 10, bold: true, color: { argb: 'FFE03131' } };
    }
  }
  if (r > 7) ws.autoFilter = { from: { row: 6, column: 1 }, to: { row: r - 1, column: COLUMNS.length } };
  else ws.getCell('A7').value = 'No hay proyectos con estos filtros.';

  return Buffer.from(await wb.xlsx.writeBuffer());
}
