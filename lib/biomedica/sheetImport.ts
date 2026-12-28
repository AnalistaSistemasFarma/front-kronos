import ExcelJS from 'exceljs';
import { SgcError } from '../sgc/errors';
import { textoCelda } from './inventarioExcel';
import { brandText } from '../brand/config';

/**
 * Generic Excel import and template for the biomedical bulk loads (2026-11-30): maintenance schedule and spare parts.
 * Finds the header row (among the first 30), reads one record per non-empty row and builds the downloadable template
 * (data sheet + instructions), like the other bulk loads of SynerLink.
 */

export const MAX_IMPORT_BYTES = 15 * 1024 * 1024;
export const MAX_IMPORT_ROWS = 20000;

export interface SheetColumn<K extends string> {
  key: K;
  header: string;
  /** Other accepted header spellings (normalized automatically). */
  aliases?: string[];
  required: boolean;
  help: string;
  width: number;
}

export interface SheetRow<K extends string> {
  row: number;
  values: Record<K, string>;
}

export const normalizeHeader = (s: string) =>
  s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^A-Za-z0-9 ]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toUpperCase();

/** A cell as text; dates come as YYYY-MM-DD. */
function cellText(v: ExcelJS.CellValue): string {
  return textoCelda(v).replace(/\s+/g, ' ').trim();
}

export async function readSheet<K extends string>(bytes: Uint8Array, columns: SheetColumn<K>[], label: string): Promise<{ rows: SheetRow<K>[]; sheet: string }> {
  if (bytes.byteLength === 0) throw new SgcError('El archivo está vacío.', 400);
  if (bytes.byteLength > MAX_IMPORT_BYTES) throw new SgcError('El archivo debe pesar máximo 15 MB.', 400);
  if (!(bytes[0] === 0x50 && bytes[1] === 0x4b)) throw new SgcError(`Cargue ${label} en Excel (.xlsx).`, 400);
  const wb = new ExcelJS.Workbook();
  try {
    await wb.xlsx.load(Buffer.from(bytes) as unknown as ArrayBuffer);
  } catch {
    throw new SgcError('No se pudo leer el Excel: verifique que sea un .xlsx válido.', 400);
  }
  const byHeader = new Map<string, K>();
  for (const c of columns) for (const h of [c.header, ...(c.aliases ?? [])]) byHeader.set(normalizeHeader(h), c.key);
  const required = columns.filter((c) => c.required).map((c) => c.key);

  for (const ws of wb.worksheets) {
    let headerRow = 0;
    let map = new Map<number, K>();
    for (let r = 1; r <= Math.min(30, ws.rowCount); r++) {
      const found = new Map<number, K>();
      ws.getRow(r).eachCell({ includeEmpty: false }, (cell, c) => {
        const key = byHeader.get(normalizeHeader(textoCelda(cell.value)));
        if (key && ![...found.values()].includes(key)) found.set(c, key);
      });
      if (required.every((k) => [...found.values()].includes(k))) {
        headerRow = r;
        map = found;
        break;
      }
    }
    if (!headerRow) continue;
    const rows: SheetRow<K>[] = [];
    for (let r = headerRow + 1; r <= ws.rowCount; r++) {
      const row = ws.getRow(r);
      const values = Object.fromEntries(columns.map((c) => [c.key, ''])) as Record<K, string>;
      let any = false;
      for (const [c, key] of map) {
        const s = cellText(row.getCell(c).value);
        if (s) {
          values[key] = s;
          any = true;
        }
      }
      if (!any) continue;
      if (rows.length >= MAX_IMPORT_ROWS) throw new SgcError(`El archivo supera ${MAX_IMPORT_ROWS} filas.`, 400);
      rows.push({ row: r, values });
    }
    return { rows, sheet: ws.name };
  }
  throw new SgcError(`No se encontró la fila de encabezados (${columns.filter((c) => c.required).map((c) => c.header).join(', ')}).`, 400);
}

export async function buildTemplate<K extends string>(opts: { sheet: string; title: string; notes: string[]; columns: SheetColumn<K>[]; examples?: string[][] }): Promise<Uint8Array> {
  const wb = new ExcelJS.Workbook();
  wb.creator = brandText('SynerLink · Ingeniería biomédica');
  const data = wb.addWorksheet(opts.sheet);
  data.addRow(opts.columns.map((c) => c.header));
  data.getRow(1).font = { bold: true };
  data.columns.forEach((col, i) => {
    col.width = opts.columns[i]?.width ?? 16;
  });
  data.views = [{ state: 'frozen', ySplit: 1 }];
  for (const e of opts.examples ?? []) data.addRow(e);
  const help = wb.addWorksheet('Instrucciones');
  help.addRow([opts.title]).font = { bold: true, size: 13 };
  for (const n of opts.notes) help.addRow([n]);
  help.addRow([]);
  help.addRow(['Columna', 'Obligatoria', 'Qué escribir']).font = { bold: true };
  for (const c of opts.columns) help.addRow([c.header, c.required ? 'Sí' : 'No', c.help]);
  help.columns.forEach((col, i) => {
    col.width = [28, 12, 90][i] ?? 20;
  });
  return new Uint8Array((await wb.xlsx.writeBuffer()) as ArrayBuffer);
}
