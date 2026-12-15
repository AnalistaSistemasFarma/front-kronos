import { readFileSync } from 'node:fs';
import path from 'node:path';
import JSZip from 'jszip';
import { describe, expect, it, vi } from 'vitest';
import { createBulkMaintenance, importSchedule, lifeRecordZipPath, lifeRecordsZip, parseEquipmentIds, safeName, scheduleMaintenance, SCHEDULE_COLUMNS } from '../bulkOperations';
import { summarizeLifeRecord } from '../lifeRecord';
import { buildTemplate, readSheet } from '../sheetImport';
import { importSpareParts, SPARE_PART_COLUMNS } from '../spareParts';
import { resolveDeliveryPoint, searchCustomers } from '../sapCustomers';

/** Bulk operations of Biomedical engineering (2026-11-30, Calidad OLP meeting). */
const access = { idCompany: 3, companyName: 'OLP', canUse: true, canConfigure: false };
const admin = { ...access, canAdmin: true };
const actor = { email: 'Ingeniero@OLP.com', ip: '10.0.0.1' };
type Row = Record<string, unknown>;

function fakeDb() {
  const st = {
    equipment: [
      { id_biomed_equipo: 1, id_company: 3, serie: 'S-1', equipo: 'Bomba', cliente: 'Clínica Norte', sede: 'Urgencias', estado: 'distribuido', intake_date: null, maintenance_interval_months: 6, scheduled_maintenance_date: null, scheduled_engineer_email: null },
      { id_biomed_equipo: 2, id_company: 3, serie: 'S-2', equipo: 'Bomba', cliente: null, sede: 'Bodega', estado: 'bodega', intake_date: null, maintenance_interval_months: null, scheduled_maintenance_date: new Date('2026-12-01T00:00:00Z'), scheduled_engineer_email: null },
    ] as Row[],
    maintenance: [] as Row[],
    events: [] as Row[],
    parts: [] as Row[],
    movements: [] as Row[],
  };
  const inIds = (where: Row, key: string, row: Row) => {
    const cond = where[key] as { in?: unknown[] } | unknown;
    return cond && typeof cond === 'object' && 'in' in (cond as object) ? (cond as { in: unknown[] }).in.includes(row[key]) : row[key] === cond;
  };
  const db = {
    st,
    user: { findFirst: vi.fn(async () => ({ name: 'Ana Ingeniera' })) },
    biomedEquipo: { // english-check-ignore: legacy Prisma model
      findMany: vi.fn(async ({ where }: { where: Row }) =>
        st.equipment.filter((e) => e.id_company === where.id_company && (where.id_biomed_equipo ? inIds(where, 'id_biomed_equipo', e) : true) && (where.serie ? inIds(where, 'serie', e) : true))
      ),
      update: vi.fn(async ({ where, data }: { where: Row; data: Row }) => Object.assign(st.equipment.find((e) => e.id_biomed_equipo === where.id_biomed_equipo)!, data)),
    },
    biomedMaintenance: {
      findMany: vi.fn(async ({ where }: { where: Row }) => st.maintenance.filter((m) => inIds(where, 'equipment_id', m) && m.kind === where.kind && m.status === where.status)),
      create: vi.fn(async ({ data }: { data: Row }) => {
        const row = { ...data, id_biomed_maintenance: st.maintenance.length + 1 };
        st.maintenance.push(row);
        return row;
      }),
    },
    biomedEquipoEvento: { create: vi.fn(async ({ data }: { data: Row }) => st.events.push(data)) }, // english-check-ignore: legacy Prisma model
    biomedSparePart: {
      findMany: vi.fn(async () => st.parts.filter((p) => p.code)),
      findFirst: vi.fn(async ({ where }: { where: Row }) => st.parts.find((p) => p.id_biomed_spare_part === where.id_biomed_spare_part) ?? null),
      create: vi.fn(async ({ data }: { data: Row }) => {
        const row = { ...data, id_biomed_spare_part: st.parts.length + 1 };
        st.parts.push(row);
        return row;
      }),
      update: vi.fn(async ({ where, data }: { where: Row; data: Row }) => Object.assign(st.parts.find((p) => p.id_biomed_spare_part === where.id_biomed_spare_part)!, data)),
    },
    biomedSparePartMovement: { create: vi.fn(async ({ data }: { data: Row }) => st.movements.push(data)) },
    subprocessUserCompany: { findMany: vi.fn(async () => [{ companyUser: { user: { email: 'Manuel@olp.com' } } }]) },
    $transaction: vi.fn(async (fn: (tx: unknown) => Promise<unknown>) => fn(db)),
  };
  return db;
}

const sheetRow = <K extends string>(row: number, values: Record<K, string>) => ({ row, values });

describe('Biomedical · bulk maintenance', () => {
  it('records the same maintenance in each selected equipment, with the session user as responsible and one bulk id', async () => {
    const db = fakeDb();
    const r = await createBulkMaintenance(db as never, access, { equipmentIds: [1, 2], performedOn: '2026-11-20', kind: 'preventive', reportNumber: 'OS-77' }, actor);
    expect(r.created).toBe(2);
    expect(db.st.maintenance.map((m) => [m.equipment_id, m.responsible, m.report_number])).toEqual([
      [1, 'Ana Ingeniera · ingeniero@olp.com', 'OS-77'],
      [2, 'Ana Ingeniera · ingeniero@olp.com', 'OS-77'],
    ]);
    // Equipment 1 has a 6-month interval; equipment 2 had a scheduled date, cleared by the preventive.
    expect(db.st.maintenance[0]!.next_due).toBeInstanceOf(Date);
    expect(db.st.equipment[1]!.scheduled_maintenance_date).toBeNull();
    expect(new Set(db.st.events.map((e) => (JSON.parse(String(e.despues)) as { bulkId: string }).bulkId)).size).toBe(1);
  });

  it('rejects an empty, too large or foreign selection', async () => {
    const db = fakeDb();
    expect(() => parseEquipmentIds([], 10)).toThrow('Seleccione al menos');
    expect(() => parseEquipmentIds([1, 2, 3], 2)).toThrow('máximo 2');
    expect(parseEquipmentIds([2, '2', 'x', 1], 5)).toEqual([2, 1]);
    await expect(createBulkMaintenance(db as never, access, { equipmentIds: [1, 99], performedOn: '2026-11-20', kind: 'corrective' }, actor)).rejects.toMatchObject({ status: 409 });
    await expect(createBulkMaintenance(db as never, access, { equipmentIds: [1], performedOn: '2999-01-01', kind: 'corrective' }, actor)).rejects.toThrow('futura');
  });
});

describe('Biomedical · maintenance scheduling', () => {
  it('a scheduled date wins over the computed one', () => {
    const eq = { intake_date: new Date('2026-01-10T00:00:00Z'), useful_life_years: null, maintenance_interval_months: 6 };
    expect(summarizeLifeRecord(eq, [], new Date('2026-03-01T00:00:00Z')).nextMaintenance).toBe('2026-07-10');
    const s = summarizeLifeRecord({ ...eq, scheduled_maintenance_date: new Date('2026-05-02T00:00:00Z') }, [], new Date('2026-03-01T00:00:00Z'));
    expect(s).toMatchObject({ nextMaintenance: '2026-05-02', scheduledMaintenance: '2026-05-02', overdue: false });
  });

  it('schedules a selection with one date and an optional interval, recorded in the history', async () => {
    const db = fakeDb();
    await expect(scheduleMaintenance(db as never, access, { equipmentIds: [1, 2], scheduledOn: '2027-02-15' }, actor)).rejects.toMatchObject({ status: 403 });
    await expect(scheduleMaintenance(db as never, admin, { equipmentIds: [1, 2], scheduledOn: '2027-02-15', intervalMonths: 0 }, actor)).rejects.toThrow('entre 1 y 120');
    // Equipment 2 already had a date: moving it needs a reason.
    await expect(scheduleMaintenance(db as never, admin, { equipmentIds: [1, 2], scheduledOn: '2027-02-15', intervalMonths: 12 }, actor)).rejects.toThrow('justificación');
    expect(await scheduleMaintenance(db as never, admin, { equipmentIds: [1, 2], scheduledOn: '2027-02-15', intervalMonths: 12, reason: 'Pedido del cliente' }, actor)).toMatchObject({ scheduled: 2 });
    expect(db.st.equipment.map((e) => [(e.scheduled_maintenance_date as Date).toISOString().slice(0, 10), e.maintenance_interval_months])).toEqual([
      ['2027-02-15', 12],
      ['2027-02-15', 12],
    ]);
    expect(db.st.events.map((e) => e.accion)).toEqual(['maintenance_scheduled', 'maintenance_scheduled']);
  });

  it('the Excel load simulates first and applies all or nothing', async () => {
    const db = fakeDb();
    const rows = [
      sheetRow(2, { serial: 'S-1', scheduledOn: '15/01/2027', intervalMonths: '6', engineer: '' }),
      sheetRow(3, { serial: 's-1', scheduledOn: '2027-01-20', intervalMonths: '', engineer: '' }),
      sheetRow(4, { serial: 'S-404', scheduledOn: '2027-01-20', intervalMonths: '', engineer: '' }),
      sheetRow(5, { serial: 'S-2', scheduledOn: 'mañana', intervalMonths: '', engineer: 'nadie@olp.com' }),
    ];
    const sim = await importSchedule(db as never, admin, rows, false, actor);
    expect(sim).toMatchObject({ read: 4, valid: 1 });
    expect(sim.errors.map((e) => [e.row, e.reason])).toEqual([
      [3, 'Serie repetida (también en la fila 2).'],
      [4, 'La serie no está en el inventario.'],
      [5, 'Fecha programada inválida.'],
    ]);
    expect(sim.sample).toEqual([{ row: 2, serial: 'S-1', scheduledOn: '2027-01-15', intervalMonths: 6 }]);
    await expect(importSchedule(db as never, admin, rows, true, actor)).rejects.toThrow('3 fila(s) con error');
    expect(db.st.events).toHaveLength(0);
    const ok = await importSchedule(db as never, admin, [rows[0]!], true, actor);
    expect(ok.applied).toBe(1);
    expect((db.st.equipment[0]!.scheduled_maintenance_date as Date).toISOString().slice(0, 10)).toBe('2027-01-15');
  });

  it('never past the regulatory date; the responsible engineer is checked and notified (2026-12-15)', async () => {
    const db = fakeDb();
    // Last preventive 2026-08-01 with next due 2027-02-01: the date can be brought forward, not moved past it.
    db.st.maintenance.push({ equipment_id: 1, kind: 'preventive', status: 'active', performed_on: new Date('2026-08-01T00:00:00Z'), next_due: new Date('2027-02-01T00:00:00Z') });
    await expect(scheduleMaintenance(db as never, admin, { equipmentIds: [1], scheduledOn: '2027-02-15' }, actor)).rejects.toThrow('S-1 (máximo 2027-02-01)');
    await expect(scheduleMaintenance(db as never, admin, { equipmentIds: [1], scheduledOn: '2027-01-20', engineerEmail: 'nadie@olp.com' }, actor)).rejects.toThrow('no es ingeniero');
    const sent: { to: string; title: string }[] = [];
    const mailer = async (m: { to: string; title: string }[]) => {
      sent.push(...m);
      return m.map((x) => ({ to: x.to, ok: true as const }));
    };
    const res = await scheduleMaintenance(db as never, admin, { equipmentIds: [1], scheduledOn: '2027-01-20', engineerEmail: 'MANUEL@olp.com' }, actor, mailer as never);
    expect(res).toMatchObject({ scheduled: 1, notified: 1 });
    expect(db.st.equipment[0]).toMatchObject({ scheduled_engineer_email: 'manuel@olp.com' });
    expect(sent[0]).toMatchObject({ to: 'manuel@olp.com', title: expect.stringMatching(/asignados · 1/) });
    expect(JSON.parse(String(db.st.events[0]!.despues))).toMatchObject({ scheduledOn: '2027-01-20', engineer: 'manuel@olp.com', limit: '2027-02-01' });
  });

  it('reads its own template back', async () => {
    const bytes = await buildTemplate({ sheet: 'Programacion', title: 'Programación', notes: [], columns: SCHEDULE_COLUMNS, examples: [['S-1', '2027-01-15', '6', '']] });
    const { rows, sheet } = await readSheet(bytes, SCHEDULE_COLUMNS, 'la programación');
    expect(sheet).toBe('Programacion');
    expect(rows).toEqual([{ row: 2, values: { serial: 'S-1', scheduledOn: '2027-01-15', intervalMonths: '6', engineer: '' } }]);
    await expect(readSheet(new Uint8Array([1, 2, 3]), SCHEDULE_COLUMNS, 'la programación')).rejects.toThrow('Excel (.xlsx)');
  });
});

describe('Biomedical · life records ZIP', () => {
  it('organizes the files by customer, delivery point and serial; stock goes to Bodega', () => {
    expect(lifeRecordZipPath({ serie: 'S-1', cliente: 'Clínica Norte', sede: 'Urgencias', estado: 'distribuido' })).toBe('Clínica Norte/Urgencias/S-1/hoja-de-vida-S-1.pdf');
    expect(lifeRecordZipPath({ serie: 'S-2', cliente: null, sede: 'Bodega', estado: 'bodega' })).toBe('Bodega/S-2/hoja-de-vida-S-2.pdf');
    expect(safeName('a/b:c*?"<>|', 'x')).toBe('a b c');
    expect(safeName('  ..  ', 'x')).toBe('x');
  });

  it('renders one PDF per equipment into the ZIP', async () => {
    const db = fakeDb();
    const extra = {
      biomedFormato: { findFirst: vi.fn(async () => null) }, // english-check-ignore: legacy Prisma model
      biomedEquipo: { // english-check-ignore: legacy Prisma model
        ...db.biomedEquipo,
        findFirst: vi.fn(async ({ where }: { where: Row }) => {
          const e = db.st.equipment.find((x) => x.id_biomed_equipo === where.id_biomed_equipo);
          return e ? { ...e, codigo_interno: null, marca: null, modelo: null, clasificacion_riesgo: null, registro_sanitario: null, zona: null, ciudad: null, item_code_sap: null, observacion: null, valor_cobro: null, novedad_at: null, intake_date: null, useful_life_years: null, updated_at: null, updated_by: null, created_at: new Date() } : null;
        }),
      },
      biomedEquipoEvento: { findMany: vi.fn(async () => []) }, // english-check-ignore: legacy Prisma model
      biomedMaintenance: { findMany: vi.fn(async () => []) },
      biomedRegistro: { findMany: vi.fn(async () => []) }, // english-check-ignore: legacy Prisma model
    };
    const renderPdf = vi.fn(async (html: string) => new TextEncoder().encode(html.slice(0, 20)));
    const { zip, files } = await lifeRecordsZip({ ...db, ...extra } as never, access, [1, 2], renderPdf, { generatedBy: 'x', generatedAt: new Date() });
    expect(files).toBe(2);
    expect(renderPdf).toHaveBeenCalledTimes(2);
    const names = Object.keys((await JSZip.loadAsync(zip)).files).filter((n) => n.endsWith('.pdf'));
    expect(names.sort()).toEqual(['Bodega/S-2/hoja-de-vida-S-2.pdf', 'Clínica Norte/Urgencias/S-1/hoja-de-vida-S-1.pdf']);
    await expect(lifeRecordsZip(db as never, access, Array.from({ length: 101 }, (_, i) => i + 1), renderPdf, { generatedBy: 'x', generatedAt: new Date() })).rejects.toThrow('máximo 100');
  });
});

describe('Biomedical · spare parts Excel load', () => {
  it('creates new ones with their initial stock and updates existing codes without touching the stock', async () => {
    const db = fakeDb();
    db.st.parts.push({ id_biomed_spare_part: 1, id_company: 3, code: 'BAT-1', name: 'Batería', stock: 4 });
    const row = (n: number, v: Partial<Record<string, string>>) =>
      sheetRow(n, { kind: '', code: '', name: '', unit: '', compatibleModel: '', location: '', initialStock: '', minStock: '', itemCodeSap: '', ...v } as Record<(typeof SPARE_PART_COLUMNS)[number]['key'], string>);
    const rows = [
      row(2, { kind: 'Repuesto', code: 'BAT-1', name: 'Batería VP5', initialStock: '99' }),
      row(3, { kind: 'Insumo', name: 'Alcohol', initialStock: '5', minStock: '2' }),
      row(4, { kind: 'Otro', name: 'X' }),
      row(5, { kind: 'Insumo', code: 'bat-1', name: 'Duplicado' }),
    ];
    const sim = await importSpareParts(db as never, access, rows, false, actor);
    expect(sim).toMatchObject({ read: 4, created: 1, updated: 1 });
    expect(sim.errors.map((e) => e.row)).toEqual([4, 5]);
    await expect(importSpareParts(db as never, access, rows, true, actor)).rejects.toThrow('2 fila(s) con error');
    const ok = await importSpareParts(db as never, access, rows.slice(0, 2), true, actor);
    expect(ok.applied).toBe(true);
    expect(db.st.parts[0]).toMatchObject({ name: 'Batería VP5', stock: 4 });
    expect(db.st.parts[1]).toMatchObject({ kind: 'supply', name: 'Alcohol', stock: 5 });
    expect(db.st.movements).toEqual([expect.objectContaining({ kind: 'in', quantity: 5, notes: 'Existencia inicial' })]);
  });
});

describe('Biomedical · SAP delivery points', () => {
  const customer = { CardCode: 'C-10', CardName: 'Clínica Norte', ShipToDefault: 'URGENCIAS', BPAddresses: [
    { AddressType: 'bo_ShipTo', AddressName: 'URGENCIAS', Street: 'Cra 1', City: 'Bogotá', County: 'Cundinamarca' },
    { AddressType: 'bo_BillTo', AddressName: 'FACTURACION', City: 'Bogotá' },
  ] };
  const get = vi.fn(async (p: string) => (p.startsWith('BusinessPartners(') ? customer : { value: [{ CardCode: 'C-10', CardName: 'Clínica Norte', City: 'Bogotá' }] })) as never;

  it('only accepts a ship-to address of the customer in SAP', async () => {
    expect(await resolveDeliveryPoint(get, 'C-10', 'URGENCIAS')).toEqual({ customerCode: 'C-10', shipToCode: 'URGENCIAS', cliente: 'Clínica Norte', sede: 'URGENCIAS', zona: 'Cundinamarca', ciudad: 'Bogotá' });
    await expect(resolveDeliveryPoint(get, 'C-10', 'FACTURACION')).rejects.toThrow('no está en SAP');
    await expect(resolveDeliveryPoint(get, '', 'URGENCIAS')).rejects.toThrow('Elija el cliente');
  });

  it('searches customers with at least 2 characters', async () => {
    expect(await searchCustomers(get, 'c')).toEqual([]);
    expect(await searchCustomers(get, 'Clín')).toEqual([{ cardCode: 'C-10', cardName: 'Clínica Norte', city: 'Bogotá' }]);
  });
});

describe('Biomedical · bulk operations · SQL', () => {
  const root = path.resolve(__dirname, '../../..');
  const read = (p: string) => readFileSync(path.join(root, p), 'utf8');
  const ddlBlock = (s: string) => s.slice(s.indexOf('SET XACT_ABORT ON;'), s.indexOf('/* DDL-BLOCK-END */'));
  it('TEST and PROD carry the migration block with their guard; only NULL columns; rollback behind a flag', () => {
    const migration = read('prisma/migrations/20261130160000_biomed_bulk_operations/migration.sql');
    const test = read('prisma/manual/2026-11-30-biomed-bulk-operations-TEST.sql');
    const prod = read('prisma/manual/2026-11-30-biomed-bulk-operations-PROD.sql');
    const rollback = read('prisma/manual/2026-11-30-biomed-bulk-operations-rollback.sql');
    expect(ddlBlock(test)).toBe(ddlBlock(migration));
    expect(ddlBlock(prod)).toBe(ddlBlock(migration));
    expect(prod.indexOf("DB_NAME() <> N'KRONOSDB'")).toBeLessThan(prod.indexOf('SET XACT_ABORT ON;'));
    expect(ddlBlock(migration)).toMatch(/ADD \[scheduled_maintenance_date\] DATE NULL/);
    expect(ddlBlock(migration)).not.toMatch(/DROP |DELETE FROM|UPDATE \[dbo\]|NOT NULL/);
    expect(rollback).toContain("SESSION_CONTEXT(N'biomed_bulk_operations_rollback_accepts_loss')");
  });
});
