import ExcelJS from 'exceljs';
import { PDFDocument } from 'pdf-lib';
import { describe, expect, it } from 'vitest';
import type { SgcMasterItem } from '../masterList';
import {
  SGC_MASTER_LIST_EXPORT_HEADERS,
  buildMasterListPdf,
  buildMasterListXlsx,
  emissionText,
  masterListExportFileName,
  masterListExportRows,
  parseMasterListExportQuery,
} from '../masterListExport';

const item = (over: Partial<SgcMasterItem> & { code: string; title: string }): SgcMasterItem => ({
  idDocument: 1,
  status: 'vigente',
  confidentiality: 'publica',
  versionNumber: 3,
  idVersion: 1,
  effectiveDate: '2026-01-01',
  reviewDueDate: '2029-01-01',
  processType: { id: 2, code: 'M', name: 'Misionales', color: 'green' },
  process: { id: 20, code: 'GC', name: 'Gestión de Calidad', department: null },
  documentType: { id: 200, code: 'PR', name: 'Procedimiento', pluralName: 'Procedimientos', alertMonths: 2 },
  ...over,
});

const meta = { companyName: 'One Latam Pharma', emittedAt: new Date('2026-12-15T19:05:00Z'), emittedBy: 'Ana Pérez (ana@olp.com)', filtersText: 'Estado: Vigente' };

describe('master list export (COD-10)', () => {
  it('parses format and the same filters as the screen', () => {
    const q = parseMasterListExportQuery(new URLSearchParams('format=pdf&status=todos&q=%20control%20&processTypeId=2&processId=abc&documentTypeId=0'));
    expect(q.format).toBe('pdf');
    expect(q.status).toBe('todos');
    expect(q.filters).toEqual({ q: 'control', processTypeId: 2, processId: null, documentTypeId: null });
    expect(parseMasterListExportQuery(new URLSearchParams('format=csv')).format).toBeNull();
  });

  it('builds one row per document with labels instead of raw codes', () => {
    const rows = masterListExportRows([item({ code: 'OLP-GC-PR-001', title: 'Control de documentos', status: 'pendiente_archivo', confidentiality: 'confidencial', versionNumber: null, effectiveDate: null })]);
    expect(rows).toEqual([['OLP-GC-PR-001', '', 'Control de documentos', 'Procedimiento', 'Misionales', 'Gestión de Calidad', '', '2029-01-01', 'Confidencial', 'Pendiente de archivo']]);
    expect(rows[0]).toHaveLength(SGC_MASTER_LIST_EXPORT_HEADERS.length);
  });

  it('stamps emission date/time in Colombia time and the emitter', () => {
    expect(emissionText(meta)).toBe('Fecha de emisión: 2026-12-15 14:05 (hora Colombia) · Emitido por: Ana Pérez (ana@olp.com)');
    expect(masterListExportFileName('xlsx', meta.emittedAt)).toBe('listado-maestro-2026-12-15-1405.xlsx');
  });

  it('Excel carries the emission line, filters and rows', async () => {
    const bytes = await buildMasterListXlsx(meta, [item({ code: 'OLP-GC-PR-001', title: 'Control de documentos' })]);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(Buffer.from(bytes) as unknown as ArrayBuffer);
    const ws = wb.getWorksheet('Listado maestro')!;
    expect(String(ws.getCell('A2').value)).toContain('Fecha de emisión: 2026-12-15 14:05');
    expect(String(ws.getCell('A3').value)).toBe('Filtros: Estado: Vigente');
    expect(ws.getRow(6).getCell(1).value).toBe('Código');
    expect(ws.getRow(7).getCell(1).value).toBe('OLP-GC-PR-001');
  });

  it('PDF paginates long lists and keeps metadata', async () => {
    const many = Array.from({ length: 120 }, (_, i) => item({ code: `OLP-GC-PR-${String(i + 1).padStart(3, '0')}`, title: `Documento con un título bastante largo para forzar el ajuste de línea número ${i + 1}` }));
    const pdf = await PDFDocument.load(await buildMasterListPdf(meta, many));
    expect(pdf.getPageCount()).toBeGreaterThan(1);
    expect(pdf.getAuthor()).toBe(meta.emittedBy);
    const empty = await PDFDocument.load(await buildMasterListPdf(meta, []));
    expect(empty.getPageCount()).toBe(1);
  });
});
