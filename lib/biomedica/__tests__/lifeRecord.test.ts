import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { closeRegistro, createRegistro, saveAnotaciones } from '../db';
import {
  NEW_EQUIPMENT_INSPECTION_ACTIVITY,
  addMonths,
  createMaintenance,
  getLifeRecord,
  lifeRecordHtml,
  parseChecklist,
  parseDate,
  saveLifeRecord,
  summarizeLifeRecord,
  voidMaintenance,
} from '../lifeRecord';

/**
 * BIOMEDICAL ENGINEERING · LIFE RECORD AND MAINTENANCE (phase 3, 2026-11-23; meeting with Juan Mora): the inspection of a
 * new equipment creates it in the inventory when it is closed; each equipment has its life record (intake, useful life,
 * interval), its maintenance (never deleted or changed: voided with a reason), its filled forms and its traceability;
 * «Generar reporte» prints it as a PDF.
 */

const access = { idCompany: 3, companyName: 'OLP', canUse: true, canConfigure: false };
const actor = { email: 'Ingeniero@OLP.com', ip: '10.0.0.1' };
type Row = Record<string, unknown>;

function matches(row: Row, where: Row = {}): boolean {
  return Object.entries(where).every(([k, cond]) => {
    if (cond !== null && typeof cond === 'object' && !(cond instanceof Date) && 'in' in (cond as Row)) return ((cond as { in: unknown[] }).in ?? []).includes(row[k]);
    return cond === null ? row[k] === null || row[k] === undefined : row[k] === cond;
  });
}

function fakeDb(activity = NEW_EQUIPMENT_INSPECTION_ACTIVITY) {
  const st = { equipment: [] as Row[], maintenance: [] as Row[], events: [] as Row[], records: [] as Row[], recordEvents: [] as Row[] };
  const form = { id_biomed_formato: 1, id_company: 3, id_document: 10, actividad: activity, is_active: true };
  const doc = { id_document: 10, code: 'OLP-GCC-04-FR-020', title: 'Inspección de equipos nuevos', status: 'vigente', current_version_id: 22 };
  const addEquipment = (data: Row) => {
    if (st.equipment.some((e) => e.id_company === data.id_company && e.serie === data.serie)) throw Object.assign(new Error('P2002'), { code: 'P2002' });
    const row: Row = {
      codigo_interno: null, marca: null, modelo: null, clasificacion_riesgo: null, registro_sanitario: null, cliente: null, sede: null, zona: null, ciudad: null,
      estado: 'bodega', item_code_sap: null, observacion: null, valor_cobro: null, novedad_at: null,
      intake_date: null, useful_life_years: null, maintenance_interval_months: null, updated_by: null, updated_at: null, created_at: new Date('2026-11-23T15:00:00Z'),
      ...data,
      id_biomed_equipo: st.equipment.length + 1,
    };
    st.equipment.push(row);
    return row;
  };
  const db = {
    st,
    addEquipment,
    user: { findFirst: vi.fn(async ({ where }: { where: Row }) => (where.email === 'ingeniero@olp.com' ? { name: 'Ana Ingeniera' } : null)) },
    sgcDocument: { findUnique: vi.fn(async () => doc), findMany: vi.fn(async () => [doc]) },
    sgcDocumentVersion: { findUnique: vi.fn(async () => ({ version_number: 2, status: 'vigente' })) },
    biomedFormato: { findFirst: vi.fn(async () => form) }, // english-check-ignore: legacy Prisma model
    biomedEquipo: { // english-check-ignore: legacy Prisma model
      findFirst: vi.fn(async ({ where }: { where: Row }) => st.equipment.find((e) => matches(e, where)) ?? null),
      create: vi.fn(async ({ data }: { data: Row }) => addEquipment(data)),
      update: vi.fn(async ({ where, data }: { where: Row; data: Row }) => Object.assign(st.equipment.find((e) => e.id_biomed_equipo === where.id_biomed_equipo)!, data)),
    },
    biomedEquipoEvento: { // english-check-ignore: legacy Prisma model
      create: vi.fn(async ({ data }: { data: Row }) => st.events.push({ ...data, id_biomed_equipo_evento: st.events.length + 1, created_at: new Date() })),
      findMany: vi.fn(async ({ where }: { where: Row }) => st.events.filter((e) => matches(e, where)).reverse()),
    },
    biomedMaintenance: {
      create: vi.fn(async ({ data }: { data: Row }) => {
        const row = { status: 'active', voided_by: null, voided_at: null, void_reason: null, report_number: null, notes: null, next_due: null, form_record_id: null, created_at: new Date(), ...data, id_biomed_maintenance: st.maintenance.length + 1 };
        st.maintenance.push(row);
        return row;
      }),
      findFirst: vi.fn(async ({ where }: { where: Row }) => st.maintenance.find((m) => matches(m, where)) ?? null),
      findMany: vi.fn(async ({ where }: { where: Row }) => st.maintenance.filter((m) => matches(m, where))),
      update: vi.fn(async ({ where, data }: { where: Row; data: Row }) => Object.assign(st.maintenance.find((m) => m.id_biomed_maintenance === where.id_biomed_maintenance)!, data)),
    },
    biomedRegistro: { // english-check-ignore: legacy Prisma model
      create: vi.fn(async ({ data }: { data: Row }) => {
        const row = { id_biomed_registro: st.records.length + 1, estado: 'borrador', data_json: '[]', created_at: new Date(), closed_at: null, equipment_id: null, equipment_json: null, ...data };
        st.records.push(row);
        return row;
      }),
      findFirst: vi.fn(async ({ where }: { where: Row }) => {
        const r = st.records.find((x) => matches(x, where));
        return r ? { ...r, formato: form } : null;
      }),
      findMany: vi.fn(async ({ where }: { where: Row }) => st.records.filter((x) => matches(x, where)).map((r) => ({ ...r, formato: form }))),
      update: vi.fn(async ({ where, data }: { where: Row; data: Row }) => Object.assign(st.records.find((x) => x.id_biomed_registro === where.id_biomed_registro)!, data)),
      updateMany: vi.fn(async ({ where, data }: { where: Row; data: Row }) => {
        const rows = st.records.filter((x) => matches(x, where));
        rows.forEach((r) => Object.assign(r, data));
        return { count: rows.length };
      }),
    },
    biomedEvento: { create: vi.fn(async ({ data }: { data: Row }) => st.recordEvents.push(data)) }, // english-check-ignore: legacy Prisma model
    $transaction: vi.fn(async (fn: (tx: unknown) => Promise<unknown>) => fn(db)),
  };
  return db;
}

/** createRegistro input for form #1 (legacy API field). */
const FORM_1 = { idFormato: 1 }; // english-check-ignore: legacy API field

const annotation = [{ id: 'a1', kind: 'text', page: 1, x: 10, y: 20, width: 12, height: 1.5, text: 'Cumple', fontFamily: 'helvetica', fontSize: 9, bold: false }];

describe('Biomedical · new-equipment inspection → inventory', () => {
  it('the inspection asks for the equipment data; when CLOSED the equipment enters stock with its intake date, linked to the record', async () => {
    const db = fakeDb();
    await expect(createRegistro(db as never, access, { ...FORM_1, equipmentData: { modelo: 'X1' } }, actor)).rejects.toThrow('Escriba el equipo');
    await expect(createRegistro(db as never, access, { ...FORM_1, equipmentData: { equipo: 'Bomba de infusión' } }, actor)).rejects.toThrow('serie');
    const { id } = await createRegistro(db as never, access, { ...FORM_1, equipmentData: { equipo: 'Bomba de infusión', modelo: 'X1', serie: 'S-100', cliente: 'Clínica', sede: 'Norte' } }, actor);
    expect(db.st.equipment).toHaveLength(0);
    expect(JSON.parse(String(db.st.records[0]!.equipment_json))).toMatchObject({ equipo: 'Bomba de infusión', serie: 'S-100', cliente: null, sede: null });
    await saveAnotaciones(db as never, access, id, annotation, actor);
    const r = await closeRegistro(db as never, access, id, actor);
    expect(r).toEqual({ closed: true, equipmentId: 1 });
    expect(db.st.equipment[0]).toMatchObject({ serie: 'S-100', estado: 'bodega', cliente: null, created_by: 'ingeniero@olp.com' });
    expect(db.st.equipment[0]!.intake_date).toBeInstanceOf(Date);
    expect(db.st.records[0]).toMatchObject({ estado: 'cerrado', equipment_id: 1 });
    expect(db.st.events[0]).toMatchObject({ accion: 'alta', justificacion: 'Inspección de ingreso OLP-GCC-04-FR-020 · registro #1' });
  });

  it('a serial already in the inventory cannot enter through an inspection (neither when created nor when closed)', async () => {
    const db = fakeDb();
    db.addEquipment({ id_company: 3, equipo: 'Bomba', serie: 'S-1', created_by: 'x' });
    await expect(createRegistro(db as never, access, { ...FORM_1, equipmentData: { equipo: 'Bomba', serie: 'S-1' } }, actor)).rejects.toMatchObject({ status: 409 });
    const { id } = await createRegistro(db as never, access, { ...FORM_1, equipmentData: { equipo: 'Bomba', serie: 'S-2' } }, actor);
    db.addEquipment({ id_company: 3, equipo: 'Bomba', serie: 'S-2', created_by: 'other' });
    await saveAnotaciones(db as never, access, id, annotation, actor);
    await expect(closeRegistro(db as never, access, id, actor)).rejects.toThrow('ya está en el inventario');
  });

  it('another form with the serial of an inventory equipment goes to its life record', async () => {
    const db = fakeDb('Mantenimientos (preventivo, correctivo, metrológico)');
    db.addEquipment({ id_company: 3, equipo: 'Bomba', serie: 'S-9', created_by: 'x' });
    await createRegistro(db as never, access, { ...FORM_1, equipo: 'Bomba', serial: 'S-9' }, actor);
    await createRegistro(db as never, access, { ...FORM_1, equipo: 'Monitor', serial: 'NOT-FOUND' }, actor);
    expect(db.st.records.map((r) => r.equipment_id)).toEqual([1, null]);
    await createRegistro(db as never, access, { ...FORM_1, equipmentId: 1 }, actor);
    expect(db.st.records[2]).toMatchObject({ equipo: 'Bomba', serial: 'S-9', equipment_id: 1 });
  });
});

describe('Biomedical · equipment release (2026-11-26)', () => {
  it('closing the release form linked to an available equipment records the «release» event in its traceability', async () => {
    const db = fakeDb('Liberación de equipos');
    db.addEquipment({ id_company: 3, equipo: 'Bomba', serie: 'S-5', created_by: 'x', estado: 'bodega' });
    const { id } = await createRegistro(db as never, access, { ...FORM_1, equipo: 'Bomba', serial: 'S-5' }, actor);
    await saveAnotaciones(db as never, access, id, annotation, actor);
    expect(await closeRegistro(db as never, access, id, actor)).toEqual({ closed: true, released: true });
    expect(db.st.events.at(-1)).toMatchObject({ accion: 'release', id_biomed_equipo: 1, justificacion: 'Liberado tras acondicionamiento: OLP-GCC-04-FR-020 · registro #1' });
    expect(db.st.equipment[0]).toMatchObject({ estado: 'bodega' });
  });
});

describe('Biomedical · life record and maintenance', () => {
  it('validates dates, months and the checklist', () => {
    expect(addMonths(new Date('2026-01-31T00:00:00Z'), 1).toISOString().slice(0, 10)).toBe('2026-02-28');
    expect(addMonths(new Date('2026-11-15T00:00:00Z'), 6).toISOString().slice(0, 10)).toBe('2027-05-15');
    expect(() => parseDate('2026-02-30', 'la fecha')).toThrow('fecha inválida');
    expect(parseDate('', 'la fecha', false)).toBeNull();
    expect(parseChecklist([{ item: 'Pantalla', result: 'ok' }, { item: '  ', result: 'ok' }])).toEqual([{ item: 'Pantalla', result: 'ok', note: null }]);
    expect(() => parseChecklist([{ item: 'Pantalla', result: 'good' }])).toThrow('Marque el resultado');
    expect(() => parseChecklist([{ item: 'A', result: 'ok' }, { item: 'a', result: 'na' }])).toThrow('repetido');
  });

  it('the summary computes the next preventive (from the last preventive or the intake), overdue and the end of useful life', () => {
    const eq = { intake_date: new Date('2025-01-10T00:00:00Z'), useful_life_years: 5, maintenance_interval_months: 6 };
    const today = new Date('2026-11-23T00:00:00Z');
    expect(summarizeLifeRecord(eq, [], today)).toMatchObject({ nextMaintenance: '2025-07-10', overdue: true, usefulLifeEnd: '2030-01-10', lastPreventive: null });
    const rows = [
      { performedOn: '2026-10-01', kind: 'preventive' as const, status: 'active' as const, nextDue: '2027-04-01' },
      { performedOn: '2026-11-01', kind: 'corrective' as const, status: 'active' as const, nextDue: null },
      { performedOn: '2026-11-20', kind: 'preventive' as const, status: 'voided' as const, nextDue: '2027-05-20' },
    ];
    expect(summarizeLifeRecord(eq, rows, today)).toMatchObject({ lastPreventive: '2026-10-01', nextMaintenance: '2027-04-01', overdue: false });
    expect(summarizeLifeRecord({ intake_date: null, useful_life_years: null, maintenance_interval_months: null }, [], today)).toMatchObject({ nextMaintenance: null, usefulLifeEnd: null });
  });

  it('the life record is filled without a reason; changing a written value requires one; everything stays in the traceability', async () => {
    const db = fakeDb();
    db.addEquipment({ id_company: 3, equipo: 'Bomba', serie: 'S-1', created_by: 'x' });
    expect(await saveLifeRecord(db as never, access, 1, { intakeDate: '2025-01-10', usefulLifeYears: 5, maintenanceIntervalMonths: 6 }, actor)).toEqual({ changed: true });
    expect(await saveLifeRecord(db as never, access, 1, { intakeDate: '2025-01-10', usefulLifeYears: 5, maintenanceIntervalMonths: 6 }, actor)).toEqual({ changed: false });
    await expect(saveLifeRecord(db as never, access, 1, { maintenanceIntervalMonths: 3 }, actor)).rejects.toThrow('por qué cambia');
    await expect(saveLifeRecord(db as never, access, 1, { maintenanceIntervalMonths: 0 }, actor)).rejects.toThrow('entre 1 y 120');
    await expect(saveLifeRecord(db as never, access, 1, { intakeDate: '2999-01-01' }, actor)).rejects.toThrow('futura');
    await saveLifeRecord(db as never, access, 1, { maintenanceIntervalMonths: 3, reason: 'Recomendación del fabricante' }, actor);
    expect(db.st.equipment[0]).toMatchObject({ maintenance_interval_months: 3, useful_life_years: 5 });
    expect(db.st.events.map((e) => e.accion)).toEqual(['life_record', 'life_record']);
    expect(JSON.parse(String(db.st.events[1]!.antes))).toEqual({ maintenance_interval_months: 6 });
  });

  it('a maintenance requires a date (not future) and kind; the responsible is the session user; preventive computes the next one; it is voided with a reason, never deleted', async () => {
    const db = fakeDb();
    db.addEquipment({ id_company: 3, equipo: 'Bomba', serie: 'S-1', created_by: 'x', maintenance_interval_months: 6 });
    await expect(createMaintenance(db as never, access, 1, { performedOn: '2026-11-01', kind: 'other', responsible: 'Byron' }, actor)).rejects.toThrow('tipo de mantenimiento');
    await expect(createMaintenance(db as never, access, 1, { performedOn: '2999-11-01', kind: 'preventive', responsible: 'Byron' }, actor)).rejects.toThrow('futura');
    const r = await createMaintenance(
      db as never,
      access,
      1,
      { performedOn: '2026-11-01', kind: 'preventive', responsible: 'Byron', reportNumber: 'R-1', checklist: [{ item: 'Pantalla', result: 'not_ok', note: 'rayada' }] },
      actor
    );
    expect(r).toEqual({ id: 1, nextDue: '2027-05-01' });
    // 2026-11-30: the responsible is the person registering it, whatever the request says.
    expect(db.st.maintenance[0]).toMatchObject({ responsible: 'Ana Ingeniera · ingeniero@olp.com' });
    await createMaintenance(db as never, access, 1, { performedOn: '2026-11-02', kind: 'corrective', responsible: 'Byron' }, actor);
    expect(db.st.maintenance[1]).toMatchObject({ kind: 'corrective', next_due: null });
    expect(JSON.parse(String(db.st.events[0]!.despues))).toMatchObject({ kind: 'preventive', notOk: ['Pantalla'], nextDue: '2027-05-01' });
    await expect(voidMaintenance(db as never, access, 1, 1, { reason: 'x' }, actor)).rejects.toThrow('motivo');
    await voidMaintenance(db as never, access, 1, 1, { reason: 'Registrado en el equipo equivocado' }, actor);
    expect(db.st.maintenance[0]).toMatchObject({ status: 'voided', voided_by: 'ingeniero@olp.com' });
    await expect(voidMaintenance(db as never, access, 1, 1, { reason: 'otra vez' }, actor)).rejects.toMatchObject({ status: 409 });
    await expect(voidMaintenance(db as never, access, 2, 1, { reason: 'de otro equipo' }, actor)).rejects.toMatchObject({ status: 404 });
  });

  it('the life record gathers summary, maintenance, forms and history; the report escapes text and carries the current form', async () => {
    const db = fakeDb();
    db.addEquipment({ id_company: 3, equipo: 'Bomba <b>', serie: 'S-1', created_by: 'x', maintenance_interval_months: 6, intake_date: new Date('2026-01-01T00:00:00Z') });
    await createMaintenance(db as never, access, 1, { performedOn: '2026-11-01', kind: 'preventive', responsible: 'Byron', checklist: [{ item: 'Cableado', result: 'ok' }] }, actor);
    await createRegistro(db as never, { ...access }, { ...FORM_1, equipmentData: { equipo: 'Otro', serie: 'S-77' } }, actor);
    db.st.records[0]!.equipment_id = 1;
    const h = await getLifeRecord(db as never, access, 1);
    expect(h.summary).toMatchObject({ intakeDate: '2026-01-01', lastPreventive: '2026-11-01', nextMaintenance: '2027-05-01' });
    expect(h.maintenance).toHaveLength(1);
    expect(h.formRecords[0]).toMatchObject({ code: 'OLP-GCC-04-FR-020', activity: NEW_EQUIPMENT_INSPECTION_ACTIVITY });
    expect(h.history.map((x) => x.action)).toContain('maintenance');
    const html = lifeRecordHtml(h, { code: 'OLP-GCC-04-FR-030', title: 'Hoja de vida', version: 1 }, { companyName: 'OLP', generatedBy: 'ingeniero@olp.com', generatedAt: new Date('2026-11-23T20:00:00Z') });
    expect(html).toContain('Bomba &lt;b&gt;');
    expect(html).not.toContain('Bomba <b>');
    expect(html).toContain('Formato OLP-GCC-04-FR-030 · V1');
    expect(html).toContain('Cableado: <b>OK</b>');
    expect(lifeRecordHtml(h, null, { companyName: 'OLP', generatedBy: 'x', generatedAt: new Date() })).toContain('Reporte del sistema');
    await expect(getLifeRecord(db as never, { ...access, canUse: false }, 1)).rejects.toMatchObject({ status: 403 });
    await expect(getLifeRecord(db as never, { ...access, idCompany: 1 }, 1)).rejects.toMatchObject({ status: 404 });
  });
});

describe('Biomedical · life record · SQL', () => {
  const root = path.resolve(__dirname, '../../..');
  const read = (p: string) => readFileSync(path.join(root, p), 'utf8');
  const ddlBlock = (s: string) => s.slice(s.indexOf('SET XACT_ABORT ON;'), s.indexOf('/* DDL-BLOCK-END */'));
  const migration = read('prisma/migrations/20261123150000_biomed_life_record/migration.sql');
  const test = read('prisma/manual/2026-11-23-biomed-life-record-TEST.sql');
  const prod = read('prisma/manual/2026-11-23-biomed-life-record-PROD.sql');
  const rollback = read('prisma/manual/2026-11-23-biomed-life-record-rollback.sql');

  it('TEST and PROD carry the same DDL block as the migration, with their guard first', () => {
    expect(ddlBlock(test)).toBe(ddlBlock(migration));
    expect(ddlBlock(prod)).toBe(ddlBlock(migration));
    expect(test.indexOf("DB_NAME() NOT IN (N'KRONOSDB_PRUEBAS', N'kronos_ci')")).toBeLessThan(test.indexOf('SET XACT_ABORT ON;'));
    expect(prod.indexOf("DB_NAME() <> N'KRONOSDB'")).toBeLessThan(prod.indexOf('SET XACT_ABORT ON;'));
  });

  it('only additive in dbo (NULL columns and a new table), maintenance without delete or change, rollback behind a flag', () => {
    const b = ddlBlock(migration);
    expect(b).not.toMatch(/\bsgc\./);
    expect(b).not.toMatch(/DROP |DELETE FROM|UPDATE \[dbo\]/);
    expect(b).toMatch(/ADD \[intake_date\] DATE NULL/);
    expect(b).toMatch(/CHECK \(\[kind\] IN \(N'preventive', N'corrective', N'metrological'\)\)/);
    expect(b).toContain('biomed_maintenance_guard');
    expect(b).toContain('no se borra');
    expect(rollback).toContain("SESSION_CONTEXT(N'biomed_life_record_rollback_accepts_loss')");
    expect(rollback.indexOf('THROW 51595')).toBeLessThan(rollback.indexOf('DROP TABLE'));
  });
});
