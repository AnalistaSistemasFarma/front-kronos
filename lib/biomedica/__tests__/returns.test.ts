import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { biomedEngineerEmails, listReturnReasons, notifyReturn, resolveReturnReason, saveReturnReason } from '../returns';
import type { SgcEmailMessage } from '../../sgc/email';

type Row = Record<string, unknown>;
const access = { idCompany: 3, companyName: 'ONE LATAM PHARMA', canUse: true, canConfigure: false };

function fakeDb(grants: { email: string; idCompany: number; active?: boolean }[] = []) {
  const reasons: Row[] = [];
  let id = 0;
  const match = (r: Row, where: Row) => Object.entries(where).every(([k, v]) => r[k] === v);
  return {
    reasons,
    biomedReturnReason: {
      findMany: async ({ where }: { where: Row }) => reasons.filter((r) => match(r, where)).sort((a, b) => Number(a.sort_order) - Number(b.sort_order)),
      findFirst: async ({ where }: { where: Row }) => reasons.find((r) => match(r, where)) ?? null,
      count: async ({ where }: { where: Row }) => reasons.filter((r) => match(r, where)).length,
      create: async ({ data }: { data: Row }) => {
        if (reasons.some((r) => r.id_company === data.id_company && r.label === data.label)) throw Object.assign(new Error('dup'), { code: 'P2002' });
        const row = { active: true, ...data, id_biomed_return_reason: ++id };
        reasons.push(row);
        return row;
      },
      update: async ({ where, data }: { where: Row; data: Row }) => Object.assign(reasons.find((r) => match(r, where))!, data),
    },
    subprocessUserCompany: {
      findMany: async ({ where }: { where: { companyUser: { id_company: number } } }) =>
        grants.filter((g) => g.idCompany === where.companyUser.id_company && g.active !== false).map((g) => ({ companyUser: { user: { email: g.email } } })),
    },
  };
}

describe('Biomedical returns · reasons', () => {
  it('creates, lists, deactivates and resolves only active reasons of the company', async () => {
    const db = fakeDb();
    const a = await saveReturnReason(db as never, access, { label: '  Fin de   contrato ' }, 'Byron@OLP.com');
    await saveReturnReason(db as never, access, { label: 'Falla técnica' }, 'byron@olp.com');
    await expect(saveReturnReason(db as never, access, { label: 'Fin de contrato' }, 'byron@olp.com')).rejects.toMatchObject({ status: 409 });
    await expect(saveReturnReason(db as never, access, { label: 'x' }, 'byron@olp.com')).rejects.toMatchObject({ status: 400 });
    expect((await listReturnReasons(db as never, access)).map((r) => r.label)).toEqual(['Fin de contrato', 'Falla técnica']);
    expect(db.reasons[0]).toMatchObject({ created_by: 'byron@olp.com', sort_order: 1 });
    expect(await resolveReturnReason(db as never, 3, a.id)).toBe('Fin de contrato');
    await saveReturnReason(db as never, access, { id: a.id, active: false }, 'byron@olp.com');
    expect((await listReturnReasons(db as never, access)).map((r) => r.label)).toEqual(['Falla técnica']);
    expect((await listReturnReasons(db as never, access, true)).length).toBe(2);
    await expect(resolveReturnReason(db as never, 3, a.id)).rejects.toMatchObject({ status: 400 });
    await expect(resolveReturnReason(db as never, 4, 2)).rejects.toMatchObject({ status: 400 });
    await expect(saveReturnReason(db as never, { ...access, idCompany: 4 }, { id: 2, active: false }, 'x@olp.com')).rejects.toMatchObject({ status: 404 });
    await expect(listReturnReasons(db as never, { ...access, canUse: false })).rejects.toMatchObject({ status: 403 });
  });
});

describe('Biomedical returns · email notice', () => {
  it('emails each biomedical engineer of the company once, with the reason and the series', async () => {
    const db = fakeDb([
      { email: 'Byron@olp.com', idCompany: 3 },
      { email: 'byron@olp.com', idCompany: 3 },
      { email: 'andrea@olp.com', idCompany: 3 },
      { email: 'otro@farma.com', idCompany: 1 },
    ]);
    expect(await biomedEngineerEmails(db as never, 3)).toEqual(['byron@olp.com', 'andrea@olp.com']);
    const sent: SgcEmailMessage[] = [];
    const res = await notifyReturn(
      db as never,
      async (m) => {
        sent.push(...m);
        return m.map((x) => ({ to: x.to, ok: true as const }));
      },
      access,
      { equipment: [{ serie: 'SK1', equipo: 'BOMBA', modelo: 'VP5', cliente: 'SANSMED' }, { serie: 'SK2', equipo: 'BOMBA', modelo: 'VP5', cliente: 'SANSMED' }], reason: 'Fin de contrato', notes: null, actorEmail: 'byron@olp.com', at: new Date('2026-12-14T21:00:00Z') }
    );
    expect(res).toHaveLength(2);
    expect(sent[0]!.title).toMatch(/2 equipo/);
    expect(sent[0]!.rows).toEqual(
      expect.arrayContaining([
        { label: 'Series', value: 'SK1, SK2' },
        { label: 'Cliente', value: 'SANSMED' },
        { label: 'Causal', value: 'Fin de contrato' },
      ])
    );
    expect(await notifyReturn(fakeDb() as never, async () => [], access, { equipment: [], reason: 'x', notes: null, actorEmail: 'a@b.c' })).toEqual([]);
  });
});

describe('Biomedical returns · SQL scripts', () => {
  const read = (p: string) => readFileSync(join(process.cwd(), p), 'utf8');
  const ddlBlock = (s: string) => s.slice(s.indexOf('SET XACT_ABORT ON;'), s.indexOf('/* DDL-BLOCK-END */'));
  it('TEST and PROD carry the migration block with their guard; additive only; rollback behind a flag', () => {
    const migration = read('prisma/migrations/20261214220000_biomed_returns_software/migration.sql');
    const test = read('prisma/manual/2026-12-14-biomed-returns-software-TEST.sql');
    const prod = read('prisma/manual/2026-12-14-biomed-returns-software-PROD.sql');
    const rollback = read('prisma/manual/2026-12-14-biomed-returns-software-rollback.sql');
    expect(ddlBlock(test)).toBe(ddlBlock(migration));
    expect(ddlBlock(prod)).toBe(ddlBlock(migration));
    expect(prod.indexOf("DB_NAME() <> N'KRONOSDB'")).toBeLessThan(prod.indexOf('SET XACT_ABORT ON;'));
    expect(test.indexOf("DB_NAME() NOT IN (N'KRONOSDB_PRUEBAS'")).toBeLessThan(test.indexOf('SET XACT_ABORT ON;'));
    expect(ddlBlock(migration)).toMatch(/ADD \[software_version\] NVARCHAR\(100\) NULL/);
    expect(ddlBlock(migration)).not.toMatch(/DROP |DELETE FROM|UPDATE \[dbo\]/);
    expect(rollback).toContain("SESSION_CONTEXT(N'biomed_returns_rollback_accepts_loss')");
  });
});
