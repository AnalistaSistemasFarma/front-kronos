/**
 * Gantt-style sheet for the Excel exports of Projects (2026-12-10, Nicolás Rivera, SynerLink prod
 * conv 1 msg 50739): the timeline drawn in Excel, one column per WEEK (Monday) and colored cells.
 *
 * The bars are CONDITIONAL FORMATTING, not static fills: each row keeps its dates in real date
 * cells (start, planned end, end = real end or cut date) and the rules color the week cells that
 * overlap them. Editing a date in Excel moves the bar. Rules, highest priority first:
 *   1. the done part of the bar (progress) in the strong status color;
 *   2. the rest of the bar in the light status color;
 *   3. the overrun past the planned end (end > planned end) in red;
 *   4. the week of the cut date ("today") in light red.
 *
 * Shared by the portfolio export (lib/proyectos/portfolio-export-xlsx.ts) and the single-project
 * schedule export (lib/proyectos/schedule-export-xlsx.ts). Server side only (ExcelJS).
 */
import type { Workbook, Worksheet } from 'exceljs';
import { diasEntre, lunesDe, sumarDias } from './cronograma-rules';

/** One row of the sheet: a group header (company, "Tareas"…) or an item with its dates. */
export type GanttSheetRow =
  | { kind: 'group'; label: string }
  | {
      kind: 'item';
      label: string;
      /** 0 = top level, 1 = sub-item (activity of a request). */
      indent?: number;
      responsible: string;
      /** YYYY-MM-DD. */
      start: string;
      plannedEnd: string;
      /** Where the bar really ends: the real end, or the cut date for an open item past its planned end. */
      end: string;
      /** Must be one of the legend labels (it picks the color). */
      statusLabel: string;
      /** 0–100, or null when the item has no progress. */
      progress: number | null;
      delayDays: number;
    };

export interface GanttSheetInput {
  sheetName: string;
  title: string;
  brandLabel: string;
  /** Cut date (YYYY-MM-DD), the red week. */
  today: string;
  /** Brand colors as #rrggbb, and the Office font. */
  accent: string;
  accent2: string;
  font: string;
  /** Status label -> bar color (#rrggbb). */
  legend: { label: string; color: string }[];
  rows: GanttSheetRow[];
  /** Header of the first column ("Proyecto", "Tarea o fase"). */
  nameHeader: string;
}

/** Fixed columns before the weeks. */
export const GANTT_FIXED_COLUMNS = ['', 'Responsable', 'Inicio', 'Fin planeado', 'Fin (real o corte)', 'Estado', 'Avance', 'Atraso (días)'] as const;
/** Upper bound of week columns (the screen timeline is capped at three years). */
export const MAX_GANTT_WEEKS = 160;
/** First data row (rows 1-4 title block, 5 months, 6 header). */
export const GANTT_FIRST_ROW = 7;

const MONTHS = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];

/** '#1a3c6e' -> 'FF1A3C6E' (ExcelJS ARGB). */
export function argb(hex: string): string {
  return `FF${hex.replace('#', '').toUpperCase().padStart(6, '0').slice(0, 6)}`;
}

/** YYYY-MM-DD as a date cell (noon UTC, so no time zone moves it a day). */
export function dateCell(iso: string | null | undefined): Date | null {
  return iso ? new Date(`${iso}T12:00:00.000Z`) : null;
}

/** Mixes a color with white (amount 0..1 of white): the light variant of a bar. */
export function lighten(hex: string, amount: number): string {
  const n = Number.parseInt(hex.replace('#', '').padStart(6, '0').slice(0, 6), 16);
  const ch = (shift: number) => Math.round(((n >> shift) & 255) + (255 - ((n >> shift) & 255)) * amount);
  return `#${[16, 8, 0].map((s) => ch(s).toString(16).padStart(2, '0')).join('')}`;
}

/**
 * Mondays of the weeks the sheet shows: from the week of the earliest start to the week of the
 * latest end (or the cut date, whichever is later), at most MAX_GANTT_WEEKS.
 */
export function ganttWeeks(rows: readonly GanttSheetRow[], today: string): string[] {
  const items = rows.filter((r): r is Extract<GanttSheetRow, { kind: 'item' }> => r.kind === 'item');
  if (items.length === 0) return [];
  let from = today;
  let to = today;
  for (const r of items) {
    if (r.start < from) from = r.start;
    for (const d of [r.plannedEnd, r.end]) if (d > to) to = d;
  }
  const first = lunesDe(from);
  const n = Math.min(MAX_GANTT_WEEKS, Math.floor(diasEntre(first, lunesDe(to)) / 7) + 1);
  return Array.from({ length: n }, (_, i) => sumarDias(first, i * 7));
}

/** Spreadsheet column letters of a 1-based index (1 -> A, 27 -> AA). */
export function columnLetter(n: number): string {
  let s = '';
  for (let x = n; x > 0; x = Math.floor((x - 1) / 26)) s = String.fromCharCode(65 + ((x - 1) % 26)) + s;
  return s;
}

/** The conditional formatting rules of the week grid (exported for the tests). */
export function ganttRules(input: Pick<GanttSheetInput, 'legend'>, firstWeekCol: string): { formula: string; color: string }[] {
  const w = `${firstWeekCol}$6`;
  const r = GANTT_FIRST_ROW;
  // Week [w, w+6] overlaps the bar [start, min(planned end, end)].
  const inBar = `$C${r}<>"",${w}<=MIN($D${r},$E${r}),${w}+6>=$C${r}`;
  const rules: { formula: string; color: string }[] = [];
  for (const l of input.legend) {
    const status = `$F${r}="${l.label.replace(/"/g, '""')}"`;
    // Done part: the week starts before the progress point (start + span × progress).
    rules.push({ formula: `AND(${inBar},${status},${w}<$C${r}+($D${r}-$C${r}+1)*N($G${r}))`, color: l.color });
    rules.push({ formula: `AND(${inBar},${status})`, color: lighten(l.color, 0.6) });
  }
  rules.push({ formula: `AND($C${r}<>"",$E${r}>$D${r},${w}+6>$D${r},${w}<=$E${r})`, color: '#fa5252' });
  rules.push({ formula: `AND(${w}<=$B$3,${w}+6>=$B$3)`, color: '#ffe3e3' });
  return rules;
}

/** Adds the Gantt sheet to the workbook. */
export function addGanttSheet(wb: Workbook, input: GanttSheetInput): Worksheet {
  const weeks = ganttWeeks(input.rows, input.today);
  const fixed = GANTT_FIXED_COLUMNS.length;
  const font = input.font;
  const accent = argb(input.accent);
  const ws = wb.addWorksheet(input.sheetName, {
    views: [{ state: 'frozen', xSplit: 1, ySplit: 6 }],
    pageSetup: { orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 0, paperSize: 9 },
  });
  ws.columns = [
    { width: 44 },
    { width: 22 },
    { width: 11 },
    { width: 12 },
    { width: 16 },
    { width: 14 },
    { width: 8 },
    { width: 12 },
    ...weeks.map(() => ({ width: 3.6 })),
  ];

  // Title block. B3 holds the cut date: the "today" rule reads it.
  ws.getCell('A1').value = input.brandLabel;
  ws.getCell('A1').font = { name: font, size: 10, bold: true, color: { argb: argb(input.accent2) } };
  ws.getCell('A2').value = input.title;
  ws.getCell('A2').font = { name: font, size: 16, bold: true, color: { argb: accent } };
  ws.getRow(2).height = 24;
  ws.getCell('A3').value = 'Corte (semana en rojo claro)';
  ws.getCell('A3').font = { name: font, size: 9, color: { argb: 'FF4A5568' } };
  ws.getCell('B3').value = dateCell(input.today);
  ws.getCell('B3').numFmt = 'dd/mm/yyyy';
  ws.getCell('B3').font = { name: font, size: 9, bold: true };
  // Row 4: the colors, one swatch per status in the fixed columns (B..H, then I.. if there are more).
  ws.getCell('A4').value = 'Colores por estado';
  ws.getCell('A4').font = { name: font, size: 9, bold: true, color: { argb: 'FF4A5568' } };
  input.legend.forEach((l, i) => {
    const c = ws.getCell(4, 2 + i);
    c.value = l.label;
    c.font = { name: font, size: 8, bold: true, color: { argb: 'FFFFFFFF' } };
    c.alignment = { horizontal: 'center', shrinkToFit: true };
    c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: argb(l.color) } };
  });
  ws.getCell('A5').value = 'Tramo fuerte = avance · rojo = atraso sobre el fin planeado · las barras se recalculan si cambia una fecha.';
  ws.getCell('A5').font = { name: font, size: 9, italic: true, color: { argb: 'FF4A5568' } };

  // Row 5: month of each week (only where it changes); row 6: headers + day of each Monday.
  const header = ws.getRow(6);
  header.values = [input.nameHeader, ...GANTT_FIXED_COLUMNS.slice(1), ...weeks.map((w) => dateCell(w))];
  header.height = 20;
  header.eachCell((cell, col) => {
    cell.font = { name: font, bold: true, size: col > fixed ? 8 : 10, color: { argb: 'FFFFFFFF' } };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: accent } };
    cell.alignment = { vertical: 'middle', horizontal: col > fixed ? 'center' : undefined };
    if (col > fixed) cell.numFmt = 'dd';
  });
  let lastMonth = '';
  weeks.forEach((w, i) => {
    const month = w.slice(0, 7);
    if (month === lastMonth) return;
    lastMonth = month;
    const c = ws.getCell(5, fixed + 1 + i);
    c.value = `${MONTHS[Number(w.slice(5, 7)) - 1]} ${w.slice(2, 4)}`;
    c.font = { name: font, size: 8, bold: true, color: { argb: accent } };
    c.border = { left: { style: 'thin', color: { argb: accent } } };
  });

  let r = GANTT_FIRST_ROW;
  for (const row of input.rows) {
    const x = ws.getRow(r++);
    if (row.kind === 'group') {
      x.getCell(1).value = row.label;
      x.font = { name: font, size: 10, bold: true, color: { argb: accent } };
      for (let c = 1; c <= fixed + weeks.length; c++) x.getCell(c).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFEEF2F8' } };
      continue;
    }
    x.values = [
      row.label,
      row.responsible || '—',
      dateCell(row.start),
      dateCell(row.plannedEnd),
      dateCell(row.end),
      row.statusLabel,
      row.progress === null ? null : row.progress / 100,
      row.delayDays,
    ];
    x.font = { name: font, size: 9 };
    x.getCell(1).alignment = { indent: row.indent ?? 0 };
    for (const c of [3, 4, 5]) x.getCell(c).numFmt = 'dd/mm/yyyy';
    x.getCell(7).numFmt = '0%';
    if (row.delayDays > 0) x.getCell(8).font = { name: font, size: 9, bold: true, color: { argb: 'FFE03131' } };
    for (let c = fixed + 1; c <= fixed + weeks.length; c++) x.getCell(c).border = { left: { style: 'hair', color: { argb: 'FFDFE3EA' } } };
  }
  const lastRow = r - 1;

  if (weeks.length > 0 && lastRow >= GANTT_FIRST_ROW) {
    const firstCol = columnLetter(fixed + 1);
    const lastCol = columnLetter(fixed + weeks.length);
    const rules = ganttRules(input, firstCol);
    ws.addConditionalFormatting({
      ref: `${firstCol}${GANTT_FIRST_ROW}:${lastCol}${lastRow}`,
      rules: rules.map((rule, i) => ({
        type: 'expression' as const,
        priority: i + 1,
        formulae: [rule.formula],
        style: { fill: { type: 'pattern' as const, pattern: 'solid' as const, bgColor: { argb: argb(rule.color) } } },
      })),
    });
    // The cut week in the header too.
    ws.addConditionalFormatting({
      ref: `${firstCol}6:${lastCol}6`,
      rules: [
        {
          type: 'expression',
          priority: rules.length + 1,
          formulae: [`AND(${firstCol}$6<=$B$3,${firstCol}$6+6>=$B$3)`],
          style: { fill: { type: 'pattern', pattern: 'solid', bgColor: { argb: 'FFE03131' } } },
        },
      ],
    });
  } else {
    ws.getCell(`A${GANTT_FIRST_ROW}`).value = 'No hay elementos con fechas para dibujar.';
  }
  return ws;
}
