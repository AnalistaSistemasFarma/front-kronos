import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from 'pdf-lib';
import { SGC_CONFIDENTIALITY_LABELS, SGC_DOCUMENT_STATUS_LABELS } from './constants';
import type { SgcMasterFilters, SgcMasterItem } from './masterList';
import { formatBogotaDateTime, toWinAnsiSafe } from './watermark';

/**
 * MASTER LIST EXPORT (COD-10, URS-DOC-02): the master list the person sees on
 * screen (same company, permissions and filters) as Excel (.xlsx) or PDF,
 * stamped with the emission date/time (Colombia time) and who emitted it.
 * Row building and filter parsing are pure (tested with Vitest).
 */

export const SGC_MASTER_LIST_EXPORT_FORMATS = ['xlsx', 'pdf'] as const;
export type SgcMasterListExportFormat = (typeof SGC_MASTER_LIST_EXPORT_FORMATS)[number];

export interface SgcMasterListExportMeta {
  companyName: string;
  emittedAt: Date;
  emittedBy: string;
  /** Human-readable summary of the filters applied (empty when none). */
  filtersText: string;
}

export interface SgcMasterListExportQuery {
  format: SgcMasterListExportFormat | null;
  status: string | null;
  filters: SgcMasterFilters;
}

function positiveId(raw: string | null): number | null {
  const n = Number(raw);
  return raw && Number.isInteger(n) && n > 0 ? n : null;
}

/** Reads ?format=&status=&q=&processTypeId=&processId=&documentTypeId= from the export URL. */
export function parseMasterListExportQuery(params: URLSearchParams): SgcMasterListExportQuery {
  const format = params.get('format');
  return {
    format: (SGC_MASTER_LIST_EXPORT_FORMATS as readonly string[]).includes(format ?? '') ? (format as SgcMasterListExportFormat) : null,
    status: params.get('status'),
    filters: {
      q: params.get('q')?.trim() || null,
      processTypeId: positiveId(params.get('processTypeId')),
      processId: positiveId(params.get('processId')),
      documentTypeId: positiveId(params.get('documentTypeId')),
    },
  };
}

export const SGC_MASTER_LIST_EXPORT_HEADERS = ['Código', 'Versión', 'Título', 'Tipo documental', 'Tipo de proceso', 'Proceso', 'Vigente desde', 'Próxima revisión', 'Acceso', 'Estado'] as const;

/** One row per document, in the same order and with the same columns as the screen. */
export function masterListExportRows(items: readonly SgcMasterItem[]): string[][] {
  return items.map((d) => [
    d.code,
    d.versionNumber === null ? '' : String(d.versionNumber),
    d.title,
    d.documentType.name,
    d.processType.name,
    d.process.name,
    d.effectiveDate ?? '',
    d.reviewDueDate ?? '',
    SGC_CONFIDENTIALITY_LABELS[d.confidentiality as keyof typeof SGC_CONFIDENTIALITY_LABELS] ?? d.confidentiality,
    SGC_DOCUMENT_STATUS_LABELS[d.status as keyof typeof SGC_DOCUMENT_STATUS_LABELS] ?? d.status,
  ]);
}

/** Emission line printed on both formats. */
export function emissionText(meta: Pick<SgcMasterListExportMeta, 'emittedAt' | 'emittedBy'>): string {
  return `Fecha de emisión: ${formatBogotaDateTime(meta.emittedAt)} (hora Colombia) · Emitido por: ${meta.emittedBy}`;
}

/** Download file name, e.g. listado-maestro-2026-12-15-1405.xlsx. */
export function masterListExportFileName(format: SgcMasterListExportFormat, emittedAt: Date): string {
  const stamp = formatBogotaDateTime(emittedAt).replace(' ', '-').replace(':', '');
  return `listado-maestro-${stamp}.${format}`;
}

export async function buildMasterListXlsx(meta: SgcMasterListExportMeta, items: readonly SgcMasterItem[]): Promise<Uint8Array> {
  const { default: ExcelJS } = await import('exceljs');
  const wb = new ExcelJS.Workbook();
  wb.creator = meta.emittedBy;
  wb.created = meta.emittedAt;
  const ws = wb.addWorksheet('Listado maestro');
  ws.addRow([`Listado maestro de documentos · ${meta.companyName}`]).font = { bold: true, size: 13 };
  ws.addRow([emissionText(meta)]);
  ws.addRow([meta.filtersText ? `Filtros: ${meta.filtersText}` : 'Filtros: ninguno']);
  ws.addRow([`Total: ${items.length} documento${items.length === 1 ? '' : 's'}`]);
  ws.addRow([]);
  const header = ws.addRow([...SGC_MASTER_LIST_EXPORT_HEADERS]);
  header.font = { bold: true };
  for (const row of masterListExportRows(items)) ws.addRow(row);
  ws.columns.forEach((col, i) => {
    col.width = [22, 9, 55, 22, 20, 30, 14, 16, 18, 20][i] ?? 18;
  });
  ws.views = [{ state: 'frozen', ySplit: 6 }];
  ws.autoFilter = { from: { row: 6, column: 1 }, to: { row: 6, column: SGC_MASTER_LIST_EXPORT_HEADERS.length } };
  ws.headerFooter.oddFooter = toWinAnsiSafe(`${emissionText(meta)} · Página &P de &N`);
  return new Uint8Array((await wb.xlsx.writeBuffer()) as ArrayBuffer);
}

const PAGE = { width: 841.89, height: 595.28 } as const; // A4 landscape
const MARGIN = 32;
const FONT_SIZE = 7.5;
const LINE_HEIGHT = 10;
// Column widths in points (sum = PAGE.width - 2 * MARGIN).
const PDF_COLUMNS = [92, 34, 190, 78, 64, 102, 52, 56, 60, 49.89] as const;

/** Splits text into lines that fit `width` (words longer than a line are cut). */
function wrap(text: string, font: PDFFont, size: number, width: number): string[] {
  const lines: string[] = [];
  let line = '';
  for (const word of toWinAnsiSafe(text).split(/\s+/).filter(Boolean)) {
    let w = word;
    while (font.widthOfTextAtSize(w, size) > width && w.length > 1) {
      let cut = w.length - 1;
      while (cut > 1 && font.widthOfTextAtSize(w.slice(0, cut), size) > width) cut--;
      if (line) lines.push(line);
      lines.push(w.slice(0, cut));
      line = '';
      w = w.slice(cut);
    }
    const next = line ? `${line} ${w}` : w;
    if (font.widthOfTextAtSize(next, size) > width && line) {
      lines.push(line);
      line = w;
    } else line = next;
  }
  if (line) lines.push(line);
  return lines.length ? lines : [''];
}

export async function buildMasterListPdf(meta: SgcMasterListExportMeta, items: readonly SgcMasterItem[]): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  pdf.setTitle(`Listado maestro · ${meta.companyName}`);
  pdf.setAuthor(meta.emittedBy);
  pdf.setCreationDate(meta.emittedAt);
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const ink = rgb(0.1, 0.12, 0.16);
  const muted = rgb(0.4, 0.43, 0.48);
  const line = rgb(0.75, 0.77, 0.8);
  const pages: PDFPage[] = [];
  let page!: PDFPage;
  let y = 0;

  const drawCells = (cells: readonly string[], f: PDFFont) => {
    const wrapped = cells.map((c, i) => wrap(c, f, FONT_SIZE, PDF_COLUMNS[i] - 4));
    const height = Math.max(...wrapped.map((l) => l.length)) * LINE_HEIGHT + 4;
    return { wrapped, height };
  };
  const drawRow = (cells: readonly string[], f: PDFFont) => {
    const { wrapped, height } = drawCells(cells, f);
    let x = MARGIN;
    wrapped.forEach((lines, i) => {
      lines.forEach((t, k) => page.drawText(t, { x: x + 2, y: y - 9 - k * LINE_HEIGHT, size: FONT_SIZE, font: f, color: ink }));
      x += PDF_COLUMNS[i];
    });
    y -= height;
    page.drawLine({ start: { x: MARGIN, y }, end: { x: PAGE.width - MARGIN, y }, thickness: 0.4, color: line });
  };
  const newPage = () => {
    page = pdf.addPage([PAGE.width, PAGE.height]);
    pages.push(page);
    y = PAGE.height - MARGIN;
    page.drawText(toWinAnsiSafe(`Listado maestro de documentos · ${meta.companyName}`), { x: MARGIN, y: y - 12, size: 13, font: bold, color: ink });
    page.drawText(toWinAnsiSafe(emissionText(meta)), { x: MARGIN, y: y - 26, size: 8.5, font, color: ink });
    const filters = toWinAnsiSafe(`${meta.filtersText ? `Filtros: ${meta.filtersText}` : 'Filtros: ninguno'} · Total: ${items.length} documento${items.length === 1 ? '' : 's'}`);
    page.drawText(wrap(filters, font, 8, PAGE.width - 2 * MARGIN)[0], { x: MARGIN, y: y - 38, size: 8, font, color: muted });
    y -= 48;
    drawRow(SGC_MASTER_LIST_EXPORT_HEADERS, bold);
  };

  newPage();
  for (const row of masterListExportRows(items)) {
    if (y - drawCells(row, font).height < MARGIN + 14) newPage();
    drawRow(row, font);
  }
  if (items.length === 0) page.drawText('Sin documentos para los filtros aplicados.', { x: MARGIN, y: y - 14, size: 9, font, color: muted });

  pages.forEach((p, i) => {
    const footer = toWinAnsiSafe(`${emissionText(meta)} · Página ${i + 1} de ${pages.length}`);
    p.drawText(footer, { x: MARGIN, y: MARGIN - 14, size: 7, font, color: muted });
  });
  return pdf.save();
}
