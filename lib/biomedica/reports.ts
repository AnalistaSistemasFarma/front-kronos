import { SgcError } from '../sgc/errors';
import type { BiomedAccess } from './access';
import type { BiomedDb } from './inventario';
import { COMMERCIAL_ZONES, cityDepartment, departmentZone, type CommercialZone } from './regions';
import { brandText } from '../brand/config';

/**
 * BIOMEDICAL ENGINEERING · REPORTS (2026-12-15; CCAA meeting 2026-12-14):
 *  - spare parts used per commercial zone in a year (Mauricio asks how much each zone spends in spare parts);
 *  - damaged and missing pumps per customer in a year, with the value to charge (yearly report for Andrea Barragán).
 * Read only.
 */

function assertCanUse(access: BiomedAccess) {
  if (!access.canUse) throw new SgcError('Sin acceso a Ingeniería biomédica.', 403);
}

export function parseYear(raw: unknown, now: Date = new Date()): number {
  const y = Number(raw);
  if (raw === null || raw === undefined || raw === '') return now.getUTCFullYear();
  if (!Number.isInteger(y) || y < 2020 || y > 2100) throw new SgcError('Año inválido.', 400);
  return y;
}

const yearRange = (year: number) => ({ gte: new Date(Date.UTC(year, 0, 1)), lt: new Date(Date.UTC(year + 1, 0, 1)) });
const round2 = (n: number) => Math.round(n * 100) / 100;

export interface ZonePartUse {
  zone: CommercialZone | 'Sin zona';
  quantity: number;
  parts: { id: number; code: string | null; name: string; quantity: number }[];
}

/** Spare parts and supplies taken out for an equipment in the year, by the zone of the equipment's city. */
export async function sparePartsByZone(db: BiomedDb, access: BiomedAccess, year: number): Promise<{ year: number; zones: ZonePartUse[]; withoutEquipment: number }> {
  assertCanUse(access);
  const moves = await db.biomedSparePartMovement.findMany({
    where: { id_company: access.idCompany, kind: 'out', created_at: yearRange(year) },
    select: { id_biomed_spare_part: true, quantity: true, equipment_id: true },
    take: 50000,
  });
  const equipmentIds = [...new Set(moves.map((m) => m.equipment_id).filter((x): x is number => x !== null))];
  const cityOf = new Map<number, string | null>();
  for (let i = 0; i < equipmentIds.length; i += 1000) {
    const rows = await db.biomedEquipo.findMany({ where: { id_company: access.idCompany, id_biomed_equipo: { in: equipmentIds.slice(i, i + 1000) } }, select: { id_biomed_equipo: true, ciudad: true } });
    for (const r of rows) cityOf.set(r.id_biomed_equipo, r.ciudad);
  }
  const partIds = [...new Set(moves.map((m) => m.id_biomed_spare_part))];
  const parts = partIds.length ? await db.biomedSparePart.findMany({ where: { id_company: access.idCompany, id_biomed_spare_part: { in: partIds } }, select: { id_biomed_spare_part: true, code: true, name: true } }) : [];
  const partOf = new Map(parts.map((p) => [p.id_biomed_spare_part, p]));
  const zones = new Map<ZonePartUse['zone'], Map<number, number>>();
  let withoutEquipment = 0;
  for (const m of moves) {
    // An «out» stores a negative quantity in some loads: what counts is how much was used.
    const q = Math.abs(Number(m.quantity));
    if (m.equipment_id === null) {
      withoutEquipment = round2(withoutEquipment + q);
      continue;
    }
    const zone = departmentZone(cityDepartment(cityOf.get(m.equipment_id))) ?? 'Sin zona';
    const byPart = zones.get(zone) ?? new Map<number, number>();
    byPart.set(m.id_biomed_spare_part, round2((byPart.get(m.id_biomed_spare_part) ?? 0) + q));
    zones.set(zone, byPart);
  }
  const order: ZonePartUse['zone'][] = [...COMMERCIAL_ZONES, 'Sin zona'];
  return {
    year,
    withoutEquipment,
    zones: order
      .filter((z) => zones.has(z))
      .map((zone) => {
        const list = [...zones.get(zone)!].map(([id, quantity]) => ({ id, code: partOf.get(id)?.code ?? null, name: partOf.get(id)?.name ?? `#${id}`, quantity })).sort((a, b) => b.quantity - a.quantity);
        return { zone, quantity: round2(list.reduce((a, p) => a + p.quantity, 0)), parts: list };
      }),
  };
}

export interface CustomerDamage {
  customer: string;
  damaged: number;
  missing: number;
  value: number;
  withoutValue: number;
}

/** Pumps marked damaged or missing in the year, by the customer they were at, with the value frozen when marked. */
export async function damageReport(db: BiomedDb, access: BiomedAccess, year: number): Promise<{ year: number; customers: CustomerDamage[]; total: number }> {
  assertCanUse(access);
  const events = await db.biomedEquipoEvento.findMany({
    where: { id_company: access.idCompany, accion: { in: ['danado', 'faltante'] }, created_at: yearRange(year) },
    select: { accion: true, antes: true, despues: true },
    take: 50000,
  });
  const byCustomer = new Map<string, CustomerDamage>();
  for (const e of events) {
    const before = e.antes ? (JSON.parse(e.antes) as { cliente?: string | null }) : {};
    const after = e.despues ? (JSON.parse(e.despues) as { valorCobro?: number | null }) : {}; // english-check-ignore: legacy event JSON key
    const customer = before.cliente?.trim() || '(sin cliente)';
    const x = byCustomer.get(customer) ?? { customer, damaged: 0, missing: 0, value: 0, withoutValue: 0 };
    if (e.accion === 'danado') x.damaged += 1;
    else x.missing += 1;
    if (typeof after.valorCobro === 'number') x.value = round2(x.value + after.valorCobro);
    else x.withoutValue += 1;
    byCustomer.set(customer, x);
  }
  const customers = [...byCustomer.values()].sort((a, b) => b.value - a.value || b.damaged + b.missing - (a.damaged + a.missing) || a.customer.localeCompare(b.customer, 'es'));
  return { year, customers, total: round2(customers.reduce((a, c) => a + c.value, 0)) };
}

/** The damage report as an Excel file. */
export async function damageReportXlsx(report: Awaited<ReturnType<typeof damageReport>>, companyName: string): Promise<Uint8Array> {
  const { default: ExcelJS } = await import('exceljs');
  const wb = new ExcelJS.Workbook();
  wb.creator = brandText('SynerLink · Ingeniería biomédica');
  const ws = wb.addWorksheet(`Daños ${report.year}`);
  ws.addRow([`Equipos dañados y faltantes por cliente · ${report.year} · ${companyName}`]).font = { bold: true, size: 13 };
  ws.addRow([]);
  const header = ws.addRow(['Cliente', 'Dañados', 'Faltantes', 'Valor (COP)', 'Sin valor unitario']);
  header.font = { bold: true };
  for (const c of report.customers) ws.addRow([c.customer, c.damaged, c.missing, c.value, c.withoutValue]);
  ws.addRow(['Total', report.customers.reduce((a, c) => a + c.damaged, 0), report.customers.reduce((a, c) => a + c.missing, 0), report.total, report.customers.reduce((a, c) => a + c.withoutValue, 0)]).font = { bold: true };
  ws.getColumn(4).numFmt = '#,##0';
  ws.columns.forEach((col, i) => {
    col.width = [48, 12, 12, 18, 18][i] ?? 14;
  });
  return new Uint8Array((await wb.xlsx.writeBuffer()) as ArrayBuffer);
}
