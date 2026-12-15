import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { buildEvidenceFile, buildSignaturePayload, computeRecordHash, sha256HexOf } from '../signature/record';
import { jobTitleLabel, normalizeJobTitle, resolveSignatureJobTitles, SGC_JOB_TITLE_UNKNOWN } from '../signature/jobTitle';
import { currentJobTitle, recordSignerJobTitle, signatureJobTitles, storedJobTitles } from '../db/signerJobTitle';
import type { SgcDb } from '../db/catalogs';

/**
 * COD-12 (URS-FLU-01 / 21 CFR 11.50): the SGC electronic signature shows the signer job title together
 * with name, date/time and meaning. The job title is resolved at signing time and frozen.
 */

const root = path.resolve(__dirname, '../../..');
const src = (p: string) => readFileSync(path.join(root, p), 'utf8');

const payload = () =>
  buildSignaturePayload({
    uid: '11111111-2222-3333-4444-555555555555',
    idCompany: 3,
    idRequest: 10,
    idTask: 20,
    idTaskAssignee: 30,
    signerEmail: 'ana@olp.co',
    signerName: 'Ana',
    meaning: 'aprobo',
    reason: 'Apruebo el documento para su emisión.',
    signedAt: new Date('2026-12-15T15:00:00Z'),
    content: { kind: 'borrador_adjunto', ref: 'adjunto:7', name: 'PR.docx', sha256: 'a'.repeat(64) },
    masterSha256: null,
    ip: null,
    userAgent: null,
  });

describe('COD-12 · signer job title (pure)', () => {
  it('normalizes and labels the job title; unknown shows «Cargo no registrado»', () => {
    expect(normalizeJobTitle('  Jefe   de  Calidad ')).toBe('Jefe de Calidad');
    expect(normalizeJobTitle('   ')).toBeNull();
    expect(normalizeJobTitle(null)).toBeNull();
    expect(normalizeJobTitle('x'.repeat(300))).toHaveLength(200);
    expect(jobTitleLabel(null)).toBe(SGC_JOB_TITLE_UNKNOWN);
    expect(SGC_JOB_TITLE_UNKNOWN).toBe('Cargo no registrado');
  });

  it('the frozen job title wins over the current cargo, even when it was unknown; legacy signatures fall back', () => {
    const sigs = [
      { id_signature: 1, signer_email: 'ana@olp.co' },
      { id_signature: 2, signer_email: 'luis@olp.co' },
      { id_signature: 3, signer_email: ' Eva@OLP.co ' },
      { id_signature: 4, signer_email: 'sin@olp.co' },
    ];
    const stored = new Map<number, string | null>([
      [1, 'Analista de Calidad'],
      [2, null],
    ]);
    const current = new Map([
      ['ana@olp.co', 'Director Técnico'],
      ['luis@olp.co', 'Jefe de Producción'],
      ['eva@olp.co', 'Químico Farmacéutico'],
    ]);
    const out = resolveSignatureJobTitles(sigs, stored, current);
    expect(out.get(1)).toBe('Analista de Calidad');
    expect(out.get(2)).toBe(SGC_JOB_TITLE_UNKNOWN);
    expect(out.get(3)).toBe('Químico Farmacéutico');
    expect(out.get(4)).toBe(SGC_JOB_TITLE_UNKNOWN);
  });

  it('the evidence file carries the job title (covered by the record hash) without changing the payload hash', () => {
    const p = payload();
    const plain = buildEvidenceFile(p);
    const withTitle = buildEvidenceFile(p, { signerJobTitle: 'Jefe de Calidad' });
    expect(JSON.parse(new TextDecoder().decode(withTitle.bytes)).signerJobTitle).toBe('Jefe de Calidad');
    expect(JSON.parse(new TextDecoder().decode(plain.bytes)).signerJobTitle).toBeUndefined();
    expect(withTitle.fileName).toBe(plain.fileName);
    // Different evidence => different record hash: altering the job title breaks the chain.
    expect(computeRecordHash(p, sha256HexOf(withTitle.bytes), null)).not.toBe(computeRecordHash(p, sha256HexOf(plain.bytes), null));
  });
});

describe('COD-12 · signer job title (storage)', () => {
  const dbWith = (exists: boolean, rows: { id_signature: number; job_title: string | null }[] = []) => {
    const executeRaw = vi.fn(async () => 1);
    const queryRaw = vi.fn(async (strings: TemplateStringsArray) => (strings.join('?').includes('OBJECT_ID') ? [{ ok: exists ? 1 : 0 }] : rows));
    const db = {
      $queryRaw: queryRaw,
      $executeRaw: executeRaw,
      sgcCargoMember: { findMany: vi.fn(async () => [{ user_email: 'luis@olp.co', id_cargo: 7 }]) },
      cargo: { findMany: vi.fn(async () => [{ id_cargo: 7, nombre_normalizado: 'Jefe de Producción' }]) },
    };
    return { db: db as unknown as SgcDb, executeRaw, queryRaw };
  };

  it('records the job title inside the signing transaction (insert only, parameterized)', async () => {
    const { db, executeRaw } = dbWith(true);
    await recordSignerJobTitle(db as never, 15, '  Jefe de Calidad ', new Date('2026-12-15T15:00:00Z'));
    expect(executeRaw).toHaveBeenCalledTimes(1);
    const [strings, ...values] = executeRaw.mock.calls[0] as unknown as [TemplateStringsArray, ...unknown[]];
    expect(strings.join('?')).toMatch(/^INSERT INTO \[sgc\]\.\[signature_signer_job_title\]/);
    expect(values).toEqual([15, 'Jefe de Calidad', new Date('2026-12-15T15:00:00Z')]);
  });

  it('does not block signing when the table is not there yet', async () => {
    const { db, executeRaw } = dbWith(false);
    await recordSignerJobTitle(db as never, 15, 'Jefe de Calidad', new Date());
    expect(executeRaw).not.toHaveBeenCalled();
    expect(await storedJobTitles(db, [1, 2])).toEqual(new Map());
  });

  it('resolves the current cargo at signing time and the frozen one afterwards', async () => {
    const { db } = dbWith(true, [{ id_signature: 1, job_title: null }]);
    expect(await currentJobTitle(db, 3, ' Luis@OLP.co ')).toBe('Jefe de Producción');
    expect(await currentJobTitle(db, 3, 'nadie@olp.co')).toBeNull();
    const titles = await signatureJobTitles(db, 3, [
      { id_signature: 1, signer_email: 'luis@olp.co' },
      { id_signature: 2, signer_email: 'luis@olp.co' },
    ]);
    expect(titles.get(1)).toBe(SGC_JOB_TITLE_UNKNOWN);
    expect(titles.get(2)).toBe('Jefe de Producción');
  });

  it('the signature record, the controlled PDF and the request screen use the frozen job title', () => {
    const rec = src('lib/sgc/db/signatureRecord.ts');
    expect(rec).toContain('await recordSignerJobTitle(tx, row.id_signature, jobTitle, s.now)');
    expect(rec).toContain('buildEvidenceFile(payload, { signerJobTitle: jobTitleLabel(jobTitle) })');
    const sig = src('lib/sgc/db/signatures.ts');
    expect(sig).toContain('signerJobTitle: jobTitles.get(s.id_signature) ?? SGC_JOB_TITLE_UNKNOWN');
    expect(src('lib/sgc/pdf/controlledPdf.ts')).toContain("w.row('Cargo', s.signerJobTitle)");
    expect(src('lib/sgc/db/requests.ts')).toContain('signerJobTitle: jobTitles.get(sg.id_signature) ?? SGC_JOB_TITLE_UNKNOWN');
    expect(src('components/sgc/signature/SgcSignaturesCard.tsx')).toContain('Cargo: {s.signerJobTitle}');
  });

  it('the SQL scripts are additive, idempotent, guarded by DB_NAME() and keep the table insert only', () => {
    const test = src('prisma/manual/2026-12-15-sgc-signer-job-title-TEST.sql');
    const prod = src('prisma/manual/2026-12-15-sgc-signer-job-title-PROD.sql');
    expect(test).toContain("IF DB_NAME() <> N'KRONOSDB_PRUEBAS'");
    expect(prod).toContain("IF DB_NAME() <> N'KRONOSDB'");
    for (const s of [test, prod]) {
      expect(s).toMatch(/IF OBJECT_ID\(N'sgc\.signature_signer_job_title', N'U'\) IS NULL/);
      expect(s).toMatch(/INSTEAD OF UPDATE, DELETE/);
      expect(s).not.toMatch(/ALTER TABLE \[sgc\]\.\[signature\]|DROP |UPDATE \[sgc\]/);
    }
  });
});
