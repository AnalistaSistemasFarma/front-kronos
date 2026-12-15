import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { listSpareParts, moveSparePart, saveSparePart, sparePartMovements } from '../spareParts';
import { maintenanceSchedule } from '../lifeRecord';

/** Spare parts and supplies, and the maintenance schedule (Biomedical engineering, 2026-11-26). */
const access = { idCompany: 3, companyName: 'OLP', canUse: true, canConfigure: false };
const actor = { email: 'Ingeniero@OLP.com' };
type Row = Record<string, unknown>;

function fakeDb() {
  const st = { parts: [] as Row[], movements: [] as Row[], equipment: [{ id_biomed_equipo: 7, id_company: 3, serie: 'S-7', equipo: 'Bomba' }] as Row[], maintenance: [] as Row[] };
  const db = {
    st,
    biomedSparePart: {
      findMany: vi.fn(async () => st.parts),
      findFirst: vi.fn(async ({ where }: { where: Row }) => st.parts.find((r) => r.id_biomed_spare_part === where.id_biomed_spare_part && r.id_company === where.id_company) ?? null),
      create: vi.fn(async ({ data }: { data: Row }) => {
        const r = { id_biomed_spare_part: st.parts.length + 1, unit: 'unidad', stock: 0, min_stock: null, code: null, compatible_model: null, location: null, item_code_sap: null, active: true, ...data };
        st.parts.push(r);
        return r;
      }),
      update: vi.fn(async ({ where, data }: { where: Row; data: Row }) => Object.assign(st.parts.find((r) => r.id_biomed_spare_part === where.id_biomed_spare_part)!, data)),
      updateMany: vi.fn(async ({ where, data }: { where: Row; data: Row }) => {
        const r = st.parts.find((x) => x.id_biomed_spare_part === where.id_biomed_spare_part && Number(x.stock) === Number(where.stock));
        if (!r) return { count: 0 };
        Object.assign(r, data);
        return { count: 1 };
      }),
    },
    biomedSparePartMovement: {
      create: vi.fn(async ({ data }: { data: Row }) => st.movements.push({ id_biomed_spare_part_movement: st.movements.length + 1, created_at: new Date(), ...data })),
      findMany: vi.fn(async () => [...st.movements].reverse()),
    },
    biomedEquipo: { // english-check-ignore: legacy Prisma model
      findFirst: vi.fn(async ({ where }: { where: Row }) => st.equipment.find((e) => e.id_biomed_equipo === where.id_biomed_equipo && e.id_company === where.id_company) ?? null),
      findMany: vi.fn(async ({ where }: { where: Row }) => (where.maintenance_interval_months ? st.equipment.filter((e) => e.maintenance_interval_months) : st.equipment)),
    },
    biomedMaintenance: { findMany: vi.fn(async () => st.maintenance) },
    $transaction: vi.fn(async (fn: (tx: unknown) => Promise<unknown>) => fn(db)),
  };
  return db;
}

describe('Biomedical · spare parts and supplies', () => {
  it('creation with initial stock (recorded as an input); the data form never edits the stock', async () => {
    const db = fakeDb();
    await expect(saveSparePart(db as never, access, { kind: 'other', name: 'X' }, actor)).rejects.toThrow('repuesto o insumo');
    const { id } = await saveSparePart(db as never, access, { kind: 'spare_part', name: 'Batería BeneFusion', initialStock: 5, minStock: 2 }, actor);
    expect(db.st.parts[0]).toMatchObject({ stock: 5, created_by: 'ingeniero@olp.com' });
    expect(db.st.movements[0]).toMatchObject({ kind: 'in', quantity: 5, resulting_stock: 5 });
    await saveSparePart(db as never, access, { id, kind: 'spare_part', name: 'Batería BeneFusion VP5', stock: 999 }, actor);
    expect(db.st.parts[0]).toMatchObject({ name: 'Batería BeneFusion VP5', stock: 5 });
    expect((await listSpareParts(db as never, access))[0]).toMatchObject({ stock: 5, belowMin: false });
  });

  it('an output is linked to the equipment and never leaves negative stock; an adjustment requires a reason; everything stays in the history', async () => {
    const db = fakeDb();
    await saveSparePart(db as never, access, { kind: 'supply', name: 'Alcohol isopropílico', initialStock: 3, minStock: 2 }, actor);
    await expect(moveSparePart(db as never, access, 1, { kind: 'out', quantity: 4 }, actor)).rejects.toMatchObject({ status: 409 });
    expect(await moveSparePart(db as never, access, 1, { kind: 'out', quantity: 2, equipmentId: 7, reference: 'MANT-1' }, actor)).toEqual({ stock: 1 });
    await expect(moveSparePart(db as never, access, 1, { kind: 'out', quantity: 1, equipmentId: 99 }, actor)).rejects.toMatchObject({ status: 404 });
    await expect(moveSparePart(db as never, access, 1, { kind: 'adjustment', quantity: 4 }, actor)).rejects.toThrow('motivo');
    expect(await moveSparePart(db as never, access, 1, { kind: 'adjustment', quantity: 4, notes: 'Conteo físico de bodega' }, actor)).toEqual({ stock: 4 });
    expect(db.st.movements.map((m) => [m.kind, m.quantity, m.resulting_stock, m.equipment_id ?? null])).toEqual([
      ['in', 3, 3, null],
      ['out', 2, 1, 7],
      ['adjustment', 3, 4, null],
    ]);
    const h = await sparePartMovements(db as never, access, 1);
    expect(h.movements.find((m) => m.kind === 'out')).toMatchObject({ equipment: 'Bomba · S-7', reference: 'MANT-1' });
    await expect(listSpareParts(db as never, { ...access, canUse: false })).rejects.toMatchObject({ status: 403 });
  });

  it('schedule: next preventive per equipment with an interval, overdue first', async () => {
    const db = fakeDb();
    db.st.equipment = [
      { id_biomed_equipo: 1, serie: 'A', equipo: 'Bomba', modelo: null, cliente: null, estado: 'bodega', intake_date: new Date('2020-01-10T00:00:00Z'), useful_life_years: null, maintenance_interval_months: 6 },
      { id_biomed_equipo: 2, serie: 'B', equipo: 'Monitor', modelo: null, cliente: 'Clínica', estado: 'distribuido', intake_date: null, useful_life_years: null, maintenance_interval_months: 12 },
    ];
    db.st.maintenance = [{ equipment_id: 2, performed_on: new Date('2026-10-01T00:00:00Z'), next_due: new Date('2027-10-01T00:00:00Z') }];
    const items = await maintenanceSchedule(db as never, access);
    expect(items.map((i) => [i.serial, i.nextDue, i.overdue])).toEqual([
      ['A', '2020-07-10', true],
      ['B', '2027-10-01', false],
    ]);
    expect((await maintenanceSchedule(db as never, access, 2028)).map((i) => i.serial)).toEqual(['A']);
  });
});

describe('Biomedical · spare parts · SQL', () => {
  const root = path.resolve(__dirname, '../../..');
  const read = (p: string) => readFileSync(path.join(root, p), 'utf8');
  const ddlBlock = (s: string) => s.slice(s.indexOf('SET XACT_ABORT ON;'), s.indexOf('/* DDL-BLOCK-END */'));
  it('TEST and PROD carry the migration block with their guard; movements are insert-only; rollback behind a flag', () => {
    const migration = read('prisma/migrations/20261126190000_biomed_spare_parts/migration.sql');
    const test = read('prisma/manual/2026-11-26-biomed-spare-parts-TEST.sql');
    const prod = read('prisma/manual/2026-11-26-biomed-spare-parts-PROD.sql');
    const rollback = read('prisma/manual/2026-11-26-biomed-spare-parts-rollback.sql');
    expect(ddlBlock(test)).toBe(ddlBlock(migration));
    expect(ddlBlock(prod)).toBe(ddlBlock(migration));
    expect(prod.indexOf("DB_NAME() <> N'KRONOSDB'")).toBeLessThan(prod.indexOf('SET XACT_ABORT ON;'));
    expect(ddlBlock(migration)).toContain('biomed_spare_part_movement_insert_only');
    expect(ddlBlock(migration)).not.toMatch(/\bsgc\./);
    expect(rollback).toContain("SESSION_CONTEXT(N'biomed_spare_parts_rollback_accepts_loss')");
  });
});
