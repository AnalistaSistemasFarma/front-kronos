import { describe, expect, it } from 'vitest';
import { damageReport, damageReportXlsx, parseYear, sparePartsByZone } from '../reports';

type Row = Record<string, unknown>;
const access = { idCompany: 3, companyName: 'OLP', canUse: true, canConfigure: false };
const inList = (where: Row, key: string, row: Row) => {
  const c = where[key] as { in?: unknown[] } | undefined;
  return !c || !c.in || c.in.includes(row[key]);
};

function fakeDb() {
  const moves: Row[] = [
    { id_company: 3, kind: 'out', id_biomed_spare_part: 1, quantity: -2, equipment_id: 10, created_at: new Date('2026-03-01T00:00:00Z') },
    { id_company: 3, kind: 'out', id_biomed_spare_part: 1, quantity: 1, equipment_id: 11, created_at: new Date('2026-04-01T00:00:00Z') },
    { id_company: 3, kind: 'out', id_biomed_spare_part: 2, quantity: 3, equipment_id: null, created_at: new Date('2026-05-01T00:00:00Z') },
  ];
  const events: Row[] = [
    { accion: 'danado', antes: JSON.stringify({ cliente: 'SANSMED' }), despues: JSON.stringify({ valorCobro: 1000 }) }, // english-check-ignore: legacy Prisma model and event JSON key
    { accion: 'faltante', antes: JSON.stringify({ cliente: 'SANSMED' }), despues: JSON.stringify({}) },
    { accion: 'danado', antes: JSON.stringify({ cliente: null }), despues: JSON.stringify({ valorCobro: 500.5 }) }, // english-check-ignore: legacy Prisma model and event JSON key
  ];
  return {
    biomedSparePartMovement: { findMany: async ({ where }: { where: Row }) => moves.filter((m) => m.kind === where.kind) },
    biomedEquipo: { // english-check-ignore: legacy Prisma model and event JSON key
      findMany: async ({ where }: { where: Row }) =>
        [
          { id_biomed_equipo: 10, ciudad: 'Pasto' },
          { id_biomed_equipo: 11, ciudad: 'Bogotá' },
        ].filter((r) => inList(where, 'id_biomed_equipo', r)),
    },
    biomedSparePart: { findMany: async () => [{ id_biomed_spare_part: 1, code: 'BAT-1', name: 'Batería' }] },
    biomedEquipoEvento: { findMany: async () => events }, // english-check-ignore: legacy Prisma model and event JSON key
  };
}

describe('Biomedical reports', () => {
  it('parses the year', () => {
    expect(parseYear('', new Date('2026-12-15T00:00:00Z'))).toBe(2026);
    expect(parseYear('2025')).toBe(2025);
    expect(() => parseYear('1999')).toThrow('Año');
  });

  it('spare parts used per commercial zone, from the city of each equipment', async () => {
    const r = await sparePartsByZone(fakeDb() as never, access, 2026);
    expect(r.zones.map((z) => [z.zone, z.quantity])).toEqual([
      ['Centro', 1],
      ['Occidente', 2],
    ]);
    expect(r.zones[1]!.parts).toEqual([{ id: 1, code: 'BAT-1', name: 'Batería', quantity: 2 }]);
    expect(r.withoutEquipment).toBe(3);
  });

  it('damaged and missing pumps per customer, with their value, and its Excel', async () => {
    const r = await damageReport(fakeDb() as never, access, 2026);
    expect(r.customers).toEqual([
      { customer: 'SANSMED', damaged: 1, missing: 1, value: 1000, withoutValue: 1 },
      { customer: '(sin cliente)', damaged: 1, missing: 0, value: 500.5, withoutValue: 0 },
    ]);
    expect(r.total).toBe(1500.5);
    const bytes = await damageReportXlsx(r, 'OLP');
    expect(bytes[0]).toBe(0x50);
    await expect(sparePartsByZone(fakeDb() as never, { ...access, canUse: false }, 2026)).rejects.toMatchObject({ status: 403 });
  });
});
