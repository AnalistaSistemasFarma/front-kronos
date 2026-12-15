import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseSignInput, pendingSignatures, signMaintenance, signedReportsHtml } from '../clientSignature';

type Row = Record<string, unknown>;
const access = { idCompany: 3, companyName: 'OLP', canUse: true, canConfigure: false };
const png = `data:image/png;base64,${'A'.repeat(300)}`;
const inList = (cond: unknown, v: unknown) => (cond && typeof cond === 'object' && 'in' in (cond as object) ? (cond as { in: unknown[] }).in.includes(v) : cond === undefined || cond === v);

function fakeDb() {
  const st = {
    maintenance: [
      { id_biomed_maintenance: 1, id_company: 3, equipment_id: 10, performed_on: new Date('2026-12-14T00:00:00Z'), kind: 'preventive', report_number: 'R-1', status: 'active', checklist_json: '[{"item":"Batería","result":"ok","note":null}]', notes: null, responsible: 'Byron' },
      { id_biomed_maintenance: 2, id_company: 3, equipment_id: 11, performed_on: new Date('2026-12-14T00:00:00Z'), kind: 'corrective', report_number: null, status: 'active', checklist_json: '[]', notes: 'Cambio de clamp', responsible: 'Byron' },
      { id_biomed_maintenance: 3, id_company: 3, equipment_id: 11, performed_on: new Date('2026-10-01T00:00:00Z'), kind: 'preventive', report_number: null, status: 'active', checklist_json: '[]', notes: null, responsible: 'Byron' },
    ] as Row[],
    signatures: [] as Row[],
    items: [] as Row[],
  };
  const db = {
    st,
    biomedMaintenance: {
      findMany: async ({ where }: { where: Row }) =>
        st.maintenance.filter(
          (m) =>
            m.id_company === where.id_company &&
            inList(where.equipment_id, m.equipment_id) &&
            inList(where.id_biomed_maintenance, m.id_biomed_maintenance) &&
            (!where.status || m.status === where.status) &&
            (!where.performed_on || (m.performed_on as Date) >= (where.performed_on as { gte: Date }).gte)
        ),
    },
    biomedClientSignatureItem: {
      findMany: async ({ where }: { where: Row }) => st.items.filter((i) => inList(where.maintenance_id, i.maintenance_id) && inList(where.id_biomed_client_signature, i.id_biomed_client_signature)),
      createMany: async ({ data }: { data: Row[] }) => st.items.push(...data),
    },
    biomedClientSignature: {
      create: async ({ data }: { data: Row }) => {
        const row = { ...data, id_biomed_client_signature: st.signatures.length + 1, signed_at: new Date('2026-12-14T20:00:00Z') };
        st.signatures.push(row);
        return row;
      },
      findFirst: async ({ where }: { where: Row }) => st.signatures.find((s) => s.id_biomed_client_signature === where.id_biomed_client_signature && s.id_company === where.id_company) ?? null,
    },
    biomedEquipo: { // english-check-ignore: legacy Prisma model
      findMany: async () => [
        { id_biomed_equipo: 10, serie: 'SK10', equipo: 'BOMBA', modelo: 'VP5', cliente: 'SANSMED', sede: 'UCI', ciudad: 'Bogotá' },
        { id_biomed_equipo: 11, serie: 'SK11', equipo: 'BOMBA', modelo: 'VP5', cliente: 'SANSMED', sede: 'UCI', ciudad: 'Bogotá' },
      ],
    },
    $transaction: async (fn: (tx: unknown) => Promise<unknown>) => fn(db),
  };
  return db;
}

describe('Biomedical · customer signature in batch (2026-12-15)', () => {
  it('validates the signature request', () => {
    expect(() => parseSignInput({ maintenanceIds: [], signerName: 'A', signaturePng: png })).toThrow('mantenimientos');
    expect(() => parseSignInput({ maintenanceIds: [1], signaturePng: png })).toThrow('nombre');
    expect(() => parseSignInput({ maintenanceIds: [1], signerName: 'A', signaturePng: 'data:image/jpeg;base64,xx' })).toThrow('Falta la firma');
    expect(() => parseSignInput({ maintenanceIds: [1], signerName: 'A', signerEmail: 'no-es-correo', signaturePng: png })).toThrow('correo');
  });

  it('lists the recent unsigned maintenance, signs them once and builds one page per report', async () => {
    const db = fakeDb();
    const now = new Date('2026-12-15T12:00:00Z');
    expect((await pendingSignatures(db as never, access, [10, 11], now)).map((p) => [p.id, p.serial])).toEqual([
      [1, 'SK10'],
      [2, 'SK11'],
    ]);
    const r = await signMaintenance(db as never, access, { maintenanceIds: [1, 2], signerName: 'Jefe de enfermería', signerEmail: 'Jefe@Clinica.com', signaturePng: png }, { email: 'Byron@OLP.com' });
    expect(r).toEqual({ id: 1, signed: 2 });
    expect(db.st.signatures[0]).toMatchObject({ customer: 'SANSMED', signer_email: 'jefe@clinica.com', created_by: 'byron@olp.com' });
    expect(await pendingSignatures(db as never, access, [10, 11], now)).toEqual([]);
    await expect(signMaintenance(db as never, access, { maintenanceIds: [1], signerName: 'X', signaturePng: png }, { email: 'a@b.c' })).rejects.toThrow('ya tienen la firma');
    const report = await signedReportsHtml(db as never, access, 1);
    expect(report.count).toBe(2);
    expect(report.html.match(/class="page"/g)).toHaveLength(2);
    expect(report.html).toContain('Cambio de clamp');
    expect(report.html).toContain(png);
    await expect(signedReportsHtml(db as never, { ...access, idCompany: 4 }, 1)).rejects.toMatchObject({ status: 404 });
  });
});

describe('Biomedical · customer signature SQL', () => {
  const read = (p: string) => readFileSync(join(process.cwd(), p), 'utf8');
  const ddlBlock = (s: string) => s.slice(s.indexOf('SET XACT_ABORT ON;'), s.indexOf('/* DDL-BLOCK-END */'));
  it('TEST and PROD repeat the migration block after their guard; rollback behind a flag', () => {
    const migration = read('prisma/migrations/20261215170000_biomed_client_signature/migration.sql');
    const test = read('prisma/manual/2026-12-15-biomed-client-signature-TEST.sql');
    const prod = read('prisma/manual/2026-12-15-biomed-client-signature-PROD.sql');
    expect(ddlBlock(test)).toBe(ddlBlock(migration));
    expect(ddlBlock(prod)).toBe(ddlBlock(migration));
    expect(prod.indexOf("DB_NAME() <> N'KRONOSDB'")).toBeLessThan(prod.indexOf('SET XACT_ABORT ON;'));
    expect(ddlBlock(migration)).not.toMatch(/DROP |DELETE FROM|UPDATE \[dbo\]/);
    expect(read('prisma/manual/2026-12-15-biomed-client-signature-rollback.sql')).toContain("SESSION_CONTEXT(N'biomed_client_signature_rollback_accepts_loss')");
  });
});
