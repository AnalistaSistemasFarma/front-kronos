import ExcelJS from 'exceljs';
import { labelKey, resolveWordLabel, type DocMarker, type DocResolvedValue } from './fields';
import type { WordTagReport } from './fillDocx';

/**
 * «Plantilla de documento» on an EXCEL template (2026-11-30, Nicolás Rivera: Calidad OLP's formats in the SGC are Excel).
 * Same marks as Word: «@{Etiqueta}» inside a cell is replaced by the field value, keeping the cell format.
 * When the workbook has no marks at all (the controlled format as it is), a cell whose text is exactly a field label
 * (with or without «:») gets the value in the first empty cell to its right, in the same row. The result is always
 * shown as a preview before it is emitted. Server only (no database).
 */

const MARK_RE = /@\{([^{}]{1,100})\}/g;
const MAX_LABEL_GAP = 6;

async function load(bytes: Uint8Array): Promise<ExcelJS.Workbook> {
  const wb = new ExcelJS.Workbook();
  try {
    await wb.xlsx.load(Buffer.from(bytes) as unknown as ArrayBuffer);
  } catch {
    throw new Error('El Excel de la plantilla no se pudo leer: verifique que sea un .xlsx válido.');
  }
  return wb;
}

/** Plain text of a cell (strings and rich text only: numbers, dates and formulas are never template text). */
function cellString(v: ExcelJS.CellValue): string | null {
  if (typeof v === 'string') return v;
  if (v && typeof v === 'object' && 'richText' in v && Array.isArray(v.richText)) return v.richText.map((r) => r.text).join('');
  return null;
}

function eachTextCell(wb: ExcelJS.Workbook, fn: (cell: ExcelJS.Cell, text: string, ws: ExcelJS.Worksheet) => void) {
  for (const ws of wb.worksheets) {
    ws.eachRow({ includeEmpty: false }, (row) => {
      row.eachCell({ includeEmpty: false }, (cell) => {
        if (cell.isMerged && cell.master !== cell) return;
        const text = cellString(cell.value);
        if (text !== null) fn(cell, text, ws);
      });
    });
  }
}

/** «@{…}» marks of the workbook and whether they resolve to a process field or a system variable. */
export async function detectXlsxTags(bytes: Uint8Array, catalog: readonly DocMarker[]): Promise<WordTagReport[]> {
  const wb = await load(bytes);
  const seen = new Set<string>();
  const out: WordTagReport[] = [];
  eachTextCell(wb, (_cell, text) => {
    for (const m of text.matchAll(MARK_RE)) {
      const tag = m[1]!.trim();
      if (seen.has(tag)) continue;
      seen.add(tag);
      out.push({ tag, key: resolveWordLabel(tag, catalog) });
    }
  });
  return out;
}

export interface FillXlsxResult {
  bytes: Uint8Array;
  /** Marks that match no field (left empty). */
  unknown: string[];
  /** Labels filled next to their cell because the workbook had no marks. */
  filledByLabel: string[];
}

/** Writes `text` keeping the cell style; a rich-text cell keeps the font of its first run. */
function writeText(cell: ExcelJS.Cell, text: string) {
  const v = cell.value;
  if (v && typeof v === 'object' && 'richText' in v && Array.isArray(v.richText) && v.richText.length) {
    cell.value = { richText: [{ ...v.richText[0]!, text }] };
  } else {
    cell.value = text;
  }
}

/** Fills the workbook. Unknown marks are emptied and reported. */
export async function fillXlsx(bytes: Uint8Array, catalog: readonly DocMarker[], values: Readonly<Record<string, DocResolvedValue>>): Promise<FillXlsxResult> {
  const wb = await load(bytes);
  const unknown = new Set<string>();
  let marks = 0;
  eachTextCell(wb, (cell, text) => {
    if (!text.includes('@{')) return;
    const replaced = text.replace(MARK_RE, (_all, label: string) => {
      marks++;
      const key = resolveWordLabel(label, catalog);
      if (!key) {
        unknown.add(label.trim());
        return '';
      }
      return values[key]?.text ?? '';
    });
    if (replaced !== text) writeText(cell, replaced);
  });

  const filledByLabel: string[] = [];
  if (marks === 0) {
    const byLabel = new Map(catalog.map((m) => [labelKey(m.label), m]));
    const used = new Set<string>();
    eachTextCell(wb, (cell, text, ws) => {
      const marker = byLabel.get(labelKey(text.replace(/[:：]\s*$/, '')));
      if (!marker || used.has(marker.key)) return;
      const value = values[marker.key]?.text ?? '';
      if (!value) return;
      const row = ws.getRow(Number(cell.row));
      const start = Number(cell.col) + (cell.isMerged ? mergedWidth(ws, cell) : 1);
      for (let c = start; c < start + MAX_LABEL_GAP; c++) {
        const target = row.getCell(c);
        if (target.isMerged && target.master !== target) continue;
        if (target.value === null || target.value === undefined || cellString(target.value)?.trim() === '') {
          target.value = value;
          used.add(marker.key);
          filledByLabel.push(marker.label);
          return;
        }
        // A non-empty cell to the right means the label is a column header, not a form field: leave it.
        return;
      }
    });
  }
  const out = new Uint8Array((await wb.xlsx.writeBuffer()) as ArrayBuffer);
  return { bytes: out, unknown: [...unknown], filledByLabel };
}

/** Columns covered by a merged master cell (1 when it is not merged horizontally). */
function mergedWidth(ws: ExcelJS.Worksheet, cell: ExcelJS.Cell): number {
  const row = Number(cell.row);
  let width = 1;
  for (let c = Number(cell.col) + 1; c < Number(cell.col) + 60; c++) {
    const next = ws.getRow(row).getCell(c);
    if (next.isMerged && next.master === cell) width++;
    else break;
  }
  return width;
}
