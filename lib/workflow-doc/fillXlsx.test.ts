import ExcelJS from 'exceljs';
import { describe, expect, it } from 'vitest';
import { buildMarkerCatalog } from './fields';
import { detectXlsxTags, fillXlsx } from './fillXlsx';
import { templateSourceFormat } from './sources';

/** Excel templates of the flows (2026-11-30): Calidad OLP's SGC formats are Excel. */
const catalog = buildMarkerCatalog([
  { id_form_field: 1, field_label: 'Área auditada', field_type: 'select' },
  { id_form_field: 2, field_label: 'Fecha programada', field_type: 'date' },
  { id_form_field: 3, field_label: 'Objetivo', field_type: 'text' },
]);
const values = { 'f:1': { text: 'Producción', html: 'Producción' }, 'f:2': { text: '15/01/2027', html: '15/01/2027' }, 'f:3': { text: 'Verificar BPA', html: 'Verificar BPA' } };

async function workbook(build: (ws: ExcelJS.Worksheet) => void): Promise<Uint8Array> {
  const wb = new ExcelJS.Workbook();
  build(wb.addWorksheet('Formato'));
  return new Uint8Array((await wb.xlsx.writeBuffer()) as ArrayBuffer);
}

async function read(bytes: Uint8Array) {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(Buffer.from(bytes) as unknown as ArrayBuffer);
  return wb.worksheets[0]!;
}

describe('Workflow templates · Excel', () => {
  it('replaces the marks inside the cells, keeps the cell style and reports unknown marks', async () => {
    const bytes = await workbook((ws) => {
      ws.getCell('A1').value = 'Área: @{Área auditada} · fecha @{fecha programada}';
      ws.getCell('A1').font = { bold: true, size: 14 };
      ws.getCell('A2').value = { richText: [{ text: '@{Objetivo}', font: { italic: true } }] };
      ws.getCell('A3').value = '@{No existe}';
      ws.getCell('B1').value = 42;
    });
    expect((await detectXlsxTags(bytes, catalog)).map((t) => [t.tag, Boolean(t.key)])).toEqual([
      ['Área auditada', true],
      ['fecha programada', true],
      ['Objetivo', true],
      ['No existe', false],
    ]);
    const r = await fillXlsx(bytes, catalog, values);
    expect(r.unknown).toEqual(['No existe']);
    expect(r.filledByLabel).toEqual([]);
    const ws = await read(r.bytes);
    expect(ws.getCell('A1').value).toBe('Área: Producción · fecha 15/01/2027');
    expect(ws.getCell('A1').font?.bold).toBe(true);
    expect(ws.getCell('A2').value).toEqual({ richText: [{ text: 'Verificar BPA', font: { italic: true } }] });
    expect(ws.getCell('A3').value).toBe('');
    expect(ws.getCell('B1').value).toBe(42);
  });

  it('without marks, writes each value in the empty cell next to the label equal to the field (skipping merged label cells)', async () => {
    const bytes = await workbook((ws) => {
      ws.getCell('A1').value = 'ÁREA AUDITADA:';
      ws.mergeCells('A2:B2');
      ws.getCell('A2').value = 'Fecha programada';
      ws.getCell('A4').value = 'Objetivo';
      ws.getCell('B4').value = 'Ya escrito';
    });
    const r = await fillXlsx(bytes, catalog, values);
    expect(r.filledByLabel).toEqual(['Área auditada', 'Fecha programada']);
    const ws = await read(r.bytes);
    expect(ws.getCell('B1').value).toBe('Producción');
    expect(ws.getCell('C2').value).toBe('15/01/2027');
    // A label followed by a filled cell is a column header, not a field: untouched.
    expect(ws.getCell('B4').value).toBe('Ya escrito');
  });

  it('accepts Word, Excel and HTML sources only', () => {
    expect(templateSourceFormat('OLP-GGC-03-FR-001.xlsx')).toBe('xlsx');
    expect(templateSourceFormat('plantilla.DOCX')).toBe('docx');
    expect(templateSourceFormat('borrador.html')).toBe('html');
    expect(templateSourceFormat('formato.pdf')).toBeNull();
  });

  it('rejects a file that is not a workbook', async () => {
    await expect(fillXlsx(new Uint8Array([1, 2, 3]), catalog, values)).rejects.toThrow('Excel de la plantilla');
  });
});
