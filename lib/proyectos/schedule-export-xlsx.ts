/**
 * Excel of ONE project's schedule (2026-12-10). Two sheets, same look as the portfolio export
 * (lib/proyectos/portfolio-export-xlsx.ts):
 *   - "Detalle": one row per task / request / activity (the project first), real date cells, a
 *     frozen header, an auto filter and the delays in red;
 *   - "Cronograma": the timeline as a Gantt, one column per week (lib/proyectos/gantt-sheet-xlsx.ts).
 * Server side only (ExcelJS).
 */
import { ESTADO_VISUAL_LABELS, fechaLargaIso } from './cronograma-rules';
import { addGanttSheet, argb, dateCell, type GanttSheetRow } from './gantt-sheet-xlsx';
import { SCHEDULE_KIND_LABELS, SCHEDULE_VISUAL_COLOR, type ScheduleExportModel, type ScheduleExportRow, type VisualStatus } from './schedule-export';
import { brandName, brandText } from '../brand/config';

export const SCHEDULE_COLUMNS: { header: string; width: number }[] = [
  { header: 'Tipo', width: 11 },
  { header: 'Tarea o fase', width: 46 },
  { header: 'Grupo', width: 22 },
  { header: 'Responsable', width: 26 },
  { header: 'Inicio', width: 12 },
  { header: 'Fin planeado', width: 13 },
  { header: 'Fin real', width: 12 },
  { header: 'Estado', width: 16 },
  { header: 'Avance', width: 9 },
  { header: 'Días de atraso', width: 14 },
];

const HEADER_ROW = 6;

/** Rows in sheet order: the project first, then each group. */
export function scheduleSheetRows(model: ScheduleExportModel): ScheduleExportRow[] {
  return [...(model.project ? [model.project] : []), ...model.groups.flatMap((g) => g.rows.map((r) => ({ ...r, group: g.title })))];
}

/** Rows of the "Cronograma" sheet. */
export function scheduleGanttRows(model: ScheduleExportModel): GanttSheetRow[] {
  const item = (r: ScheduleExportRow): GanttSheetRow => ({
    kind: 'item',
    label: r.kind === 'milestone' ? `◆ ${r.name}` : r.name,
    indent: r.kind === 'activity' ? 2 : 0,
    responsible: r.responsible,
    start: r.start,
    plannedEnd: r.plannedEnd && r.plannedEnd >= r.start ? r.plannedEnd : r.barEnd,
    end: r.barEnd,
    statusLabel: ESTADO_VISUAL_LABELS[r.visual],
    progress: r.progress,
    delayDays: r.delayDays,
  });
  const out: GanttSheetRow[] = [];
  if (model.project) out.push({ kind: 'group', label: 'Proyecto' }, item(model.project));
  for (const g of model.groups) out.push({ kind: 'group', label: `${g.title} · ${g.rows.filter((r) => r.kind !== 'activity').length}` }, ...g.rows.map(item));
  return out;
}

const LEGEND_ORDER: VisualStatus[] = ['pendiente', 'en_curso', 'hecha', 'bloqueada', 'vencida', 'abierta', 'cancelada'];

export async function buildScheduleWorkbook(model: ScheduleExportModel, logoPng: Buffer | null): Promise<Buffer> {
  const ExcelJS = (await import('exceljs')).default;
  const wb = new ExcelJS.Workbook();
  wb.creator = brandName();
  wb.created = model.generatedAt;
  const theme = model.brand.theme;
  const accent = argb(theme.primary.light);
  const accent2 = argb(theme.secondary.light);
  const font = theme.officeFont;
  const brandLabel = model.brand.companyName && model.brand.official ? theme.label : brandText('Group Shared Services');

  const ws = wb.addWorksheet('Detalle', {
    views: [{ state: 'frozen', ySplit: HEADER_ROW }],
    pageSetup: { orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 0, paperSize: 9 },
  });
  ws.columns = SCHEDULE_COLUMNS.map((c) => ({ width: c.width }));

  ws.getCell('A1').value = brandLabel;
  ws.getCell('A1').font = { name: font, size: 10, bold: true, color: { argb: accent2 } };
  ws.getCell('A2').value = `${model.title}: ${model.projectName}`;
  ws.getCell('A2').font = { name: font, size: 16, bold: true, color: { argb: accent } };
  ws.getRow(2).height = 24;
  ws.getCell('A3').value = `${model.companyName} · Corte: ${fechaLargaIso(model.today)} · Generado por ${model.viewerEmail} · ${model.total} ${model.total === 1 ? 'elemento' : 'elementos'}`;
  ws.getCell('A3').font = { name: font, size: 9, color: { argb: 'FF4A5568' } };
  ws.getCell('A4').value = model.groupByResponsible ? 'Vista: tareas agrupadas por responsable' : 'Vista: tareas y solicitudes vinculadas';
  ws.getCell('A4').font = { name: font, size: 9, italic: true, color: { argb: 'FF4A5568' } };
  if (logoPng) {
    const id = wb.addImage({ buffer: logoPng as unknown as ArrayBuffer, extension: 'png' });
    ws.addImage(id, { tl: { col: SCHEDULE_COLUMNS.length - 2, row: 0 }, ext: { width: 70, height: 70 } });
  }

  const header = ws.getRow(HEADER_ROW);
  header.values = SCHEDULE_COLUMNS.map((c) => c.header);
  header.height = 20;
  header.eachCell((cell) => {
    cell.font = { name: font, bold: true, color: { argb: 'FFFFFFFF' } };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: accent } };
    cell.alignment = { vertical: 'middle' };
    cell.border = { bottom: { style: 'thin', color: { argb: accent2 } } };
  });

  let r = HEADER_ROW + 1;
  for (const row of scheduleSheetRows(model)) {
    const x = ws.getRow(r++);
    x.values = [
      SCHEDULE_KIND_LABELS[row.kind],
      row.name,
      row.group,
      row.responsible || '—',
      dateCell(row.start),
      dateCell(row.plannedEnd),
      dateCell(row.actualEnd),
      row.statusLabel,
      row.progress === null ? null : row.progress / 100,
      row.delayDays,
    ];
    const bold = row.kind === 'project';
    x.font = { name: font, size: 10, bold };
    if (row.kind === 'activity') x.getCell(2).alignment = { indent: 2 };
    for (const c of [5, 6, 7]) x.getCell(c).numFmt = 'dd/mm/yyyy';
    x.getCell(9).numFmt = '0%';
    x.getCell(10).numFmt = '0';
    if (row.delayDays > 0) {
      x.getCell(10).font = { name: font, size: 10, bold: true, color: { argb: 'FFE03131' } };
      x.getCell(10).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFFE3E3' } };
    }
  }
  if (r > HEADER_ROW + 1) ws.autoFilter = { from: { row: HEADER_ROW, column: 1 }, to: { row: r - 1, column: SCHEDULE_COLUMNS.length } };
  else ws.getCell(`A${HEADER_ROW + 1}`).value = 'El cronograma está vacío.';

  addGanttSheet(wb, {
    sheetName: 'Cronograma',
    title: `Cronograma: ${model.projectName}`,
    brandLabel,
    today: model.today,
    accent: theme.primary.light,
    accent2: theme.secondary.light,
    font,
    legend: LEGEND_ORDER.map((v) => ({ label: ESTADO_VISUAL_LABELS[v], color: SCHEDULE_VISUAL_COLOR[v] })),
    rows: scheduleGanttRows(model),
    nameHeader: 'Tarea o fase',
  });

  return Buffer.from(await wb.xlsx.writeBuffer());
}
