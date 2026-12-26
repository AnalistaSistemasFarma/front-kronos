/**
 * Excel export of the CURRENT view of a "Mis tableros" page (filters, drill and
 * pivot layout applied). The rows come from resolveInteractive in export mode,
 * so they are already scoped to the viewer, capped by data_source.max_rows and
 * limited to declared, non-sensitive fields. Blocks the viewer may not see are
 * listed as "sin permiso" and carry no rows.
 */
import ExcelJS from 'exceljs';
import type { InteractiveResult } from './interactive';
import { dataTime, loadSummary } from './stream';
import { brandText } from '../brand/config';

const MAX_SHEET_NAME = 31;

function sheetName(base: string, used: Set<string>): string {
  const clean = base.replace(/[\\/?*[\]:]/g, ' ').replace(/\s+/g, ' ').trim() || 'Bloque';
  let name = clean.slice(0, MAX_SHEET_NAME);
  let n = 2;
  while (used.has(name.toLowerCase())) {
    const suffix = ` (${n++})`;
    name = `${clean.slice(0, MAX_SHEET_NAME - suffix.length)}${suffix}`;
  }
  used.add(name.toLowerCase());
  return name;
}

export interface ExportSummary {
  sheets: number;
  rows: number;
}

/** Describes the active filters in Spanish for the header of the workbook. */
export function describeFilters(state: { filters: Array<{ dimension: string; values: string[] }>; crossFilters: Array<{ dimension: string; value: string }>; dateRange: { from: string; to: string } | null }, labels: Record<string, string>): string {
  const parts = [
    ...state.filters.map((f) => `${labels[f.dimension] ?? f.dimension}: ${f.values.join(', ')}`),
    ...state.crossFilters.map((c) => `${labels[c.dimension] ?? c.dimension}: ${c.value}`),
  ];
  if (state.dateRange) parts.push(`Fechas: ${state.dateRange.from} a ${state.dateRange.to}`);
  return parts.length ? parts.join(' · ') : 'Sin filtros';
}

/** Time of the exported data and the companies that are missing, for the cover of a file. */
export function describeSources(sources: InteractiveResult['sources'], now: number): string {
  const { asOf } = loadSummary(sources);
  const missing = new Map<string, string[]>();
  for (const s of sources) for (const c of s.companies) if (c.state === 'failed' && !c.loadedAt && c.name) missing.set(c.name, [...(missing.get(c.name) ?? []), s.label]);
  return [asOf ? `Datos ${dataTime(asOf, now)}` : '', ...[...missing].map(([company, labels]) => `Sin datos de ${company} en ${[...new Set(labels)].join(', ')}`)].filter(Boolean).join(' · ');
}

export async function buildDashboardWorkbook(
  title: string,
  result: InteractiveResult,
  meta: { viewerEmail: string; filtersText: string; generatedAt: Date }
): Promise<{ buffer: Buffer; summary: ExportSummary }> {
  const wb = new ExcelJS.Workbook();
  wb.creator = brandText('SynerLink - Mis tableros');
  wb.created = meta.generatedAt;
  const used = new Set<string>();
  const cover = wb.addWorksheet(sheetName('Resumen', used));
  cover.addRow([title]).font = { bold: true, size: 14 };
  cover.addRow([`Generado: ${meta.generatedAt.toISOString().slice(0, 16).replace('T', ' ')} UTC`]);
  cover.addRow([`Usuario: ${meta.viewerEmail}`]);
  cover.addRow([`Filtros: ${meta.filtersText}`]);
  cover.addRow(['Datos consultados con los permisos de este usuario. No incluye costos, márgenes ni datos personales.']);
  cover.addRow([]);
  cover.addRow(['Bloque', 'Filas', 'Nota']).font = { bold: true };
  cover.getColumn(1).width = 48;
  cover.getColumn(2).width = 10;
  cover.getColumn(3).width = 60;

  let rows = 0;
  let sheets = 0;
  for (const block of result.blocks) {
    const name = block.title ?? `Bloque ${block.id + 1}`;
    if (!block.export) {
      const why = block.leaf?.kind === 'notice' ? block.leaf.text : 'Sin datos exportables';
      cover.addRow([name, 0, why]);
      continue;
    }
    const ws = wb.addWorksheet(sheetName(name, used));
    const header = ws.addRow(block.export.columns.map((c) => c.label));
    header.font = { bold: true };
    header.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE8EEF8' } };
    for (const r of block.export.rows) ws.addRow(r);
    block.export.columns.forEach((c, i) => {
      const col = ws.getColumn(i + 1);
      col.width = c.numeric ? 18 : 40;
      if (c.numeric) col.numFmt = c.format === 'money' ? '"$" #,##0' : c.format === 'percent' ? '0.0"%"' : '#,##0.##';
    });
    ws.views = [{ state: 'frozen', ySplit: 1 }];
    rows += block.export.rows.length;
    sheets += 1;
    const notes = [block.truncated ? 'Recortado al máximo de filas permitido' : '', block.ignored.length ? `Filtros no aplicables: ${block.ignored.join(', ')}` : '']
      .filter(Boolean)
      .join(' · ');
    cover.addRow([name, block.export.rows.length, notes]);
  }
  const buffer = Buffer.from(await wb.xlsx.writeBuffer());
  return { buffer, summary: { sheets, rows } };
}
