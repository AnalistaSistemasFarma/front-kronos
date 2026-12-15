import { SgcError } from '../sgc/errors';
import { qrMatrix } from '../sgc/pdf/qr';
import type { BiomedAccess } from './access';
import type { BiomedDb } from './inventario';

/**
 * BIOMEDICAL ENGINEERING · QR LABELS (2026-12-15; CCAA meeting 2026-12-14). Each pump gets a QR label that opens its page
 * in SynerLink (login required): the engineer scans it on site and records the maintenance from the phone.
 */

export const MAX_LABELS = 500;

export function equipmentUrl(appUrl: string, idCompany: number, equipmentId: number): string {
  return `${appUrl.replace(/\/+$/, '')}/process/sgc-documental/biomedica/equipo/${equipmentId}?company=${idCompany}`;
}

/** The QR as an SVG (one rect per dark module, 4-module quiet zone). */
export function qrSvg(text: string, sizeMm: number): string {
  const m = qrMatrix(text);
  const n = m.length + 8;
  const rects: string[] = [];
  m.forEach((row, r) => row.forEach((dark, c) => dark && rects.push(`<rect x="${c + 4}" y="${r + 4}" width="1" height="1"/>`)));
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${n} ${n}" width="${sizeMm}mm" height="${sizeMm}mm" shape-rendering="crispEdges"><rect width="${n}" height="${n}" fill="#fff"/><g fill="#000">${rects.join('')}</g></svg>`;
}

const esc = (v: unknown) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] as string);

/** Label sheet (A4, 3 columns) of the selected equipment. */
export async function qrLabelsHtml(db: BiomedDb, access: BiomedAccess, rawIds: unknown, appUrl: string): Promise<string> {
  if (!access.canUse) throw new SgcError('Sin acceso a Ingeniería biomédica.', 403);
  const ids = Array.isArray(rawIds) ? [...new Set(rawIds.map(Number).filter((n) => Number.isInteger(n) && n > 0))] : [];
  if (!ids.length) throw new SgcError('Seleccione al menos un equipo.', 400);
  if (ids.length > MAX_LABELS) throw new SgcError(`Máximo ${MAX_LABELS} etiquetas por vez.`, 400);
  const rows = await db.biomedEquipo.findMany({ where: { id_company: access.idCompany, id_biomed_equipo: { in: ids } }, select: { id_biomed_equipo: true, serie: true, equipo: true, modelo: true }, orderBy: { serie: 'asc' } });
  if (rows.length !== ids.length) throw new SgcError('Algún equipo seleccionado ya no está en el inventario: actualice la lista.', 409);
  const labels = rows
    .map(
      (e) =>
        `<div class="label">${qrSvg(equipmentUrl(appUrl, access.idCompany, e.id_biomed_equipo), 30)}<div class="t"><b>${esc(e.serie)}</b><br>${esc(e.equipo)}${e.modelo ? `<br>${esc(e.modelo)}` : ''}<br><span>${esc(access.companyName)}</span></div></div>`
    )
    .join('');
  return `<!doctype html><html lang="es"><head><meta charset="utf-8"><title>Etiquetas QR</title><style>
@page { size: A4; margin: 8mm; }
body { margin: 0; font-family: Arial, sans-serif; }
.grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 3mm; }
.label { display: flex; gap: 2mm; align-items: center; border: 0.3mm dashed #999; padding: 2mm; height: 34mm; break-inside: avoid; }
.t { font-size: 8pt; line-height: 1.25; } .t span { color: #555; font-size: 7pt; }
</style></head><body><div class="grid">${labels}</div></body></html>`;
}
