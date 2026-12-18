import fs from 'node:fs';
import path from 'node:path';
import { PDFDocument } from 'pdf-lib';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PrismaClient } from '../../../app/generated/prisma';
import { SGC_AUDIT_ACTIONS } from '../../../lib/sgc/audit';
import { auditEventsSha256, bogotaDayStart, type SgcAuditTrailFilters } from '../../../lib/sgc/auditTrail';
import { SGC_PROCESS_NAME, SGC_SUBPROCESS_NAMES, SGC_SUBPROCESS_URLS } from '../../../lib/sgc/constants';
import { getCatalogs } from '../../../lib/sgc/db/catalogs';
import { buildAuditReviewReport, exportCompanyAudit, listAuditReviews, queryCompanyAudit, signAuditReview } from '../../../lib/sgc/db/companyAudit';
import { SGC_REAUTH_MAX_FAILURES } from '../../../lib/sgc/signature/reauth';

/**
 * Company audit trail (COD-11, URS-AUD-03/05) against a real SQL Server
 * (ephemeral in CI): filtered query and export of sgc.audit_log for one
 * company, and the signed periodic review stored in sgc.audit_review
 * (insert-only table created by prisma/manual/2026-12-15-sgc-audit-review-TEST.sql).
 * Own company (id 127).
 */
const url = process.env.SGC_IT_DATABASE_URL;

describe.skipIf(!url)('SGC · company audit trail and signed periodic review with SQL Server', () => {
  const prisma = new PrismaClient({ datasources: { db: { url: url ?? '' } } });
  const CO = 127;
  const OTHER_CO = 128;
  const E = {
    quality: 'quality.audit127@onelatampharma.com',
    author: 'author.audit127@onelatampharma.com',
    approver: 'approver.audit127@onelatampharma.com',
    noName: 'noname.audit127@onelatampharma.com',
    locked: 'locked.audit127@onelatampharma.com',
  };
  const PASSWORD = 'Correct-Password-127';
  const verifyPassword = async (_email: string, password: string) => password === PASSWORD;
  const actor = (email: string) => ({ email, ip: '10.12.7.1', userAgent: 'vitest-company-audit' });
  const manual = (file: string) => fs.readFileSync(path.join(process.cwd(), 'prisma/manual', file), 'utf8');
  const DOC_CODE = 'AUD-127-01';
  const NOW = new Date('2026-12-01T15:00:00.000Z');
  const novemberFilters = (extra: Partial<SgcAuditTrailFilters> = {}): SgcAuditTrailFilters => ({
    from: bogotaDayStart('2026-11-01'),
    toExclusive: bogotaDayStart('2026-12-01'),
    user: null,
    documentCode: null,
    action: null,
    ...extra,
  });
  // The HTML renderer (Chromium) is replaced by pdf-lib here; the HTML itself is tested in lib/sgc/__tests__/auditReviewReport.test.ts.
  const renderedHtml: string[] = [];
  const toPdf = async (html: string) => {
    renderedHtml.push(html);
    const doc = await PDFDocument.create();
    doc.addPage();
    return doc.save();
  };
  const seeded: { id: bigint; at: Date; actor: string | null; action: string }[] = [];

  beforeAll(async () => {
    // sgc.audit_review is created by the manual TEST script (CI runs it twice before the tests).
    const [table] = await prisma.$queryRawUnsafe<{ id: number | null }[]>(`SELECT OBJECT_ID(N'sgc.audit_review', N'U') AS id`);
    if (!table?.id) throw new Error('Run prisma/manual/2026-12-15-sgc-audit-review-TEST.sql on the integration database first.');
    await prisma.$executeRawUnsafe(`
      SET IDENTITY_INSERT [dbo].[company] ON;
      IF NOT EXISTS (SELECT 1 FROM [dbo].[company] WHERE id_company = ${CO}) INSERT INTO [dbo].[company] (id_company, company) VALUES (${CO}, N'COMPANY AUDIT 127 CI');
      SET IDENTITY_INSERT [dbo].[company] OFF;`);
    await prisma.sgcCompanyConfig.upsert({ where: { id_company: CO }, create: { id_company: CO, is_active: true, storage_root: 'SGC/AUD127', activated_by: 'ci', activated_at: new Date() }, update: { is_active: true } });
    const qualityUser = await prisma.user.create({ data: { email: E.quality, name: 'QUALITY AUDIT 127' } });
    // Quality grant of the company and an SGC position, for the reviewer role in the review report.
    const proc = await prisma.process.create({ data: { process: `${SGC_PROCESS_NAME} (AUDIT 127 CI)` } });
    const qualitySub = await prisma.subprocess.create({ data: { subprocess: SGC_SUBPROCESS_NAMES.calidad, subprocess_url: SGC_SUBPROCESS_URLS.calidad, id_process: proc.id_process } });
    const qualityCompanyUser = await prisma.companyUser.create({ data: { id_company: CO, id_user: qualityUser.id } });
    await prisma.subprocessUserCompany.create({ data: { id_subprocess: qualitySub.id_subprocess, id_company_user: qualityCompanyUser.id_company_user } });
    const position = await prisma.cargo.create({ data: { nombre_normalizado: 'QUALITY LEAD AUDIT 127 CI' } });
    await prisma.sgcCargoMember.create({ data: { id_company: CO, id_cargo: position.id_cargo, user_email: E.quality, added_by: 'ci', reason: 'Company audit integration test.' } });
    await prisma.$executeRawUnsafe(manual('2026-09-30-sgc-s1-maestros-olp.sql').replace('DECLARE @IdCompany INT = 3;', `DECLARE @IdCompany INT = ${CO};`));
    const cat = await getCatalogs(prisma, CO);
    const doc = await prisma.sgcDocument.create({
      data: {
        id_company: CO,
        code: DOC_CODE,
        title: 'Audit trail integration document',
        id_document_type: cat.documentTypes.find((t) => t.code === 'IN')!.id,
        id_process_map: cat.processes.find((p) => p.code === 'GC')!.id,
        created_by: E.author,
      },
    });
    const events = [
      { occurred_at: new Date('2026-11-02T15:00:00.000Z'), actor_email: E.author, action: 'documento.creado', entity: 'document', entity_id: String(doc.id_document), detail: 'Document created.', before_json: null, after_json: JSON.stringify({ code: DOC_CODE, status: 'BORRADOR' }) },
      { occurred_at: new Date('2026-11-03T16:00:00.000Z'), actor_email: E.approver, action: 'solicitud.aprobada', entity: 'request', entity_id: '9127', detail: `Approval of ${DOC_CODE}.`, before_json: JSON.stringify({ status: 'EN_APROBACION', version: 1, password: 'never-shown' }), after_json: JSON.stringify({ status: 'APROBADA', version: 1, password: 'never-shown-2' }) },
      { occurred_at: new Date('2026-11-20T17:00:00.000Z'), actor_email: E.author, action: 'tarea.firmada', entity: 'task', entity_id: '7127', detail: '=HYPERLINK("x") formula-like detail', before_json: null, after_json: null },
    ];
    for (const e of events) {
      const row = await prisma.sgcAuditLog.create({ data: { id_company: CO, ip: '10.0.0.127', ...e } });
      seeded.push({ id: row.id_audit_log, at: row.occurred_at, actor: row.actor_email, action: row.action });
    }
    // Outside the period and from another company: never part of the results.
    await prisma.sgcAuditLog.create({ data: { id_company: CO, occurred_at: new Date('2026-10-15T15:00:00.000Z'), actor_email: E.author, action: 'documento.creado', entity: 'document', entity_id: '1' } });
    await prisma.sgcAuditLog.create({ data: { id_company: OTHER_CO, occurred_at: new Date('2026-11-10T15:00:00.000Z'), actor_email: E.author, action: 'documento.creado', entity: 'document', entity_id: '1', detail: DOC_CODE } });
  });

  afterAll(async () => {
    await prisma.sgcCompanyConfig.update({ where: { id_company: CO }, data: { is_active: false } }).catch(() => undefined);
    await prisma.$disconnect();
  });

  it('queries only the company events in the period, most recent first, and audits the query on page 1 only', async () => {
    const before = await prisma.sgcAuditLog.count({ where: { id_company: CO, action: SGC_AUDIT_ACTIONS.companyAuditQueried } });
    const page1 = await queryCompanyAudit(prisma, CO, novemberFilters(), 1, 2, actor(E.quality));
    expect(page1.total).toBe(3);
    expect(page1.events.map((e) => e.action)).toEqual(['tarea.firmada', 'solicitud.aprobada']);
    expect(page1.events[0]).toMatchObject({ actor: E.author, entity: 'task', entityId: '7127', ip: '10.0.0.127', at: '2026-11-20T17:00:00.000Z' });
    const page2 = await queryCompanyAudit(prisma, CO, novemberFilters(), 2, 2, actor(E.quality));
    expect(page2.events.map((e) => e.action)).toEqual(['documento.creado']);
    const after = await prisma.sgcAuditLog.findMany({ where: { id_company: CO, action: SGC_AUDIT_ACTIONS.companyAuditQueried }, orderBy: { id_audit_log: 'desc' } });
    expect(after.length).toBe(before + 1);
    expect(after[0]).toMatchObject({ actor_email: E.quality, entity: 'audit_log', entity_id: String(CO), ip: '10.12.7.1' });
  });

  it('filters by user, action prefix and document code (by its events and by mentions in the detail)', async () => {
    const byUser = await queryCompanyAudit(prisma, CO, novemberFilters({ user: 'approver.audit127' }), 1, 50, actor(E.quality));
    expect(byUser.events.map((e) => e.actor)).toEqual([E.approver]);
    const byAction = await queryCompanyAudit(prisma, CO, novemberFilters({ action: 'documento.' }), 1, 50, actor(E.quality));
    expect(byAction.events.map((e) => e.action)).toEqual(['documento.creado']);
    const byDocument = await queryCompanyAudit(prisma, CO, novemberFilters({ documentCode: DOC_CODE }), 1, 50, actor(E.quality));
    expect(byDocument.events.map((e) => e.action).sort()).toEqual(['documento.creado', 'solicitud.aprobada']);
    const unknownDocument = await queryCompanyAudit(prisma, CO, novemberFilters({ documentCode: 'NO-SUCH-127' }), 1, 50, actor(E.quality));
    expect(unknownDocument.total).toBe(0);
    const openRange = await queryCompanyAudit(prisma, CO, { from: null, toExclusive: bogotaDayStart('2026-11-01'), user: null, documentCode: null, action: null }, 1, 50, actor(E.quality));
    expect(openRange.events.map((e) => e.at)).toEqual(['2026-10-15T15:00:00.000Z']);
  });

  it('exports the matching events oldest first and records the export in the audit log', async () => {
    const { rows, truncated } = await exportCompanyAudit(prisma, CO, novemberFilters(), 'xlsx', actor(E.quality));
    expect(truncated).toBe(false);
    expect(rows.map((r) => r.action)).toEqual(['documento.creado', 'solicitud.aprobada', 'tarea.firmada']);
    // OQ-12: old and new values (only the changed fields; secrets masked; empty when not applicable).
    expect(rows[0]).toMatchObject({ before: [], after: [`code: ${DOC_CODE}`, 'status: BORRADOR'], beforeJson: null });
    expect(rows[1]).toMatchObject({ before: ['status: EN_APROBACION'], after: ['status: APROBADA'] });
    expect(rows[1].beforeJson).toBe('{"status":"EN_APROBACION","version":1,"password":"[oculto]"}');
    expect(JSON.stringify(rows)).not.toContain('never-shown');
    expect(rows[2]).toMatchObject({ before: [], after: [], beforeJson: null, afterJson: null });
    const last = await prisma.sgcAuditLog.findFirst({ where: { id_company: CO, action: SGC_AUDIT_ACTIONS.companyAuditQueried }, orderBy: { id_audit_log: 'desc' } });
    expect(last?.detail).toContain('XLSX (3 eventos)');
    expect(JSON.parse(last!.after_json!)).toMatchObject({ format: 'xlsx', exported: 3 });
  });

  it('a wrong password signs nothing and counts as a failed re-authentication', async () => {
    const raw = { periodFrom: '2026-11-01', periodTo: '2026-11-30', observations: 'Reviewed November events.', conclusion: 'No findings.', consentAccepted: true, password: 'wrong' };
    await expect(signAuditReview(prisma, verifyPassword, CO, raw, actor(E.quality), NOW)).rejects.toMatchObject({ status: 403 });
    expect(await listAuditReviews(prisma, CO)).toEqual([]);
    const failed = await prisma.sgcAuditLog.findFirst({ where: { actor_email: E.quality, action: SGC_AUDIT_ACTIONS.firmaReautenticacionFallida }, orderBy: { id_audit_log: 'desc' } });
    expect(failed).toMatchObject({ id_company: CO, entity: 'audit_review', entity_id: null });
  });

  it('signs the periodic review: consent, sealed events hash, insert-only row and its audit entry', async () => {
    const raw = { periodFrom: '2026-11-01', periodTo: '2026-11-30', observations: 'Reviewed November events.', conclusion: 'No findings.', consentAccepted: true, password: PASSWORD };
    const signed = await signAuditReview(prisma, verifyPassword, CO, raw, actor(E.quality), NOW);
    expect(signed).toMatchObject({ eventsCount: 3, reviewedAt: NOW.toISOString() });
    expect(signed.signatureHash).toMatch(/^[0-9a-f]{64}$/);

    const consent = await prisma.sgcSignatureConsent.findFirst({ where: { id_company: CO, user_email: E.quality } });
    expect(consent).not.toBeNull();

    const [review] = await listAuditReviews(prisma, CO);
    expect(review).toMatchObject({
      id: signed.id,
      periodFrom: '2026-11-01',
      periodTo: '2026-11-30',
      reviewerEmail: E.quality,
      reviewerName: 'QUALITY AUDIT 127',
      eventsCount: 3,
      signatureHash: signed.signatureHash,
      intact: true,
    });
    expect(review.eventsSha256).toBe(auditEventsSha256(seeded.map((e) => ({ id: e.id.toString(), at: e.at.toISOString(), actor: e.actor, action: e.action }))));

    const entry = await prisma.sgcAuditLog.findFirst({ where: { id_company: CO, action: SGC_AUDIT_ACTIONS.auditReviewSigned }, orderBy: { id_audit_log: 'desc' } });
    expect(entry).toMatchObject({ actor_email: E.quality, entity: 'audit_review', entity_id: String(signed.id) });
    expect(entry?.detail).toContain('2026-11-01 al 2026-11-30 (3 eventos)');

    await expect(prisma.$executeRawUnsafe(`UPDATE sgc.audit_review SET conclusion = N'changed' WHERE id_audit_review = ${signed.id}`)).rejects.toThrow(/solo inserci/);
    await expect(prisma.$executeRawUnsafe(`DELETE FROM sgc.audit_review WHERE id_audit_review = ${signed.id}`)).rejects.toThrow(/solo inserci/);
  });

  it('a reviewer without a SynerLink user row signs with no name, and an empty period seals zero events', async () => {
    const raw = { periodFrom: '2026-09-01', periodTo: '2026-09-30', observations: 'Reviewed September events.', conclusion: 'Nothing recorded.', consentAccepted: true, password: PASSWORD };
    const signed = await signAuditReview(prisma, verifyPassword, CO, raw, { email: E.noName.toUpperCase() }, NOW);
    expect(signed.eventsCount).toBe(0);
    const review = (await listAuditReviews(prisma, CO)).find((r) => r.id === signed.id);
    expect(review).toMatchObject({ reviewerEmail: E.noName, reviewerName: null, eventsCount: 0, intact: true });
  });

  it('a review whose stored row does not match its signature hash is reported as not intact', async () => {
    await prisma.$executeRawUnsafe(`
      INSERT INTO sgc.audit_review (id_company, period_from, period_to, reviewer_email, reviewer_name, observations, conclusion,
                                    events_count, events_sha256, consent_version, signature_hash, reviewed_at)
      VALUES (${CO}, '2026-10-01', '2026-10-31', N'${E.quality}', NULL, N'Forged review.', N'Forged.', 99, REPLICATE('a', 64), N'v1', REPLICATE('0', 64), '2026-11-01T00:00:00');`);
    const forged = (await listAuditReviews(prisma, CO)).find((r) => r.observations === 'Forged review.');
    expect(forged).toMatchObject({ intact: false, eventsCount: 99 });
  });

  it('builds the PDF report (acta) of a signed review with the reviewer role and position, and audits the download', async () => {
    const [signed] = (await listAuditReviews(prisma, CO)).filter((r) => r.observations === 'Reviewed November events.');
    const at = new Date('2026-12-02T15:05:00.000Z');
    const report = await buildAuditReviewReport(prisma, toPdf, CO, signed.id, actor(E.quality), at);
    expect(report.fileName).toBe(`acta-revision-auditoria-${signed.id}-2026-12-02-1005.pdf`);
    expect(report.review).toMatchObject({ id: signed.id, intact: true, consentVersion: signed.consentVersion });
    const pdf = await PDFDocument.load(report.bytes);
    expect(pdf.getPageCount()).toBe(1);
    expect(pdf.getTitle()).toBe(`Acta de revisión del registro de auditoría · COMPANY AUDIT 127 CI · ACTA-RA-${String(signed.id).padStart(4, '0')}`);
    expect(pdf.getAuthor()).toBe(`QUALITY AUDIT 127 (${E.quality})`);
    const html = renderedHtml[renderedHtml.length - 1];
    expect(html).toContain('<b>COMPANY AUDIT 127 CI</b>');
    expect(html).toContain('Revisó y firmó electrónicamente</b><br>QUALITY AUDIT 127<br>Aseguramiento de Calidad del SGC<br>Cargo: QUALITY LEAD AUDIT 127 CI');
    expect(html).toContain('<td class="ok">Íntegra:');

    const entry = await prisma.sgcAuditLog.findFirst({ where: { id_company: CO, action: SGC_AUDIT_ACTIONS.auditReviewReportDownloaded }, orderBy: { id_audit_log: 'desc' } });
    expect(entry).toMatchObject({ actor_email: E.quality, entity: 'audit_review', entity_id: String(signed.id), ip: '10.12.7.1' });
    expect(entry?.detail).toContain('descargada en PDF. Integridad: Íntegra.');
    expect(JSON.parse(entry!.after_json!)).toMatchObject({ format: 'pdf', fileName: report.fileName, intact: true, signatureHash: signed.signatureHash });
  });

  it('the report of an altered review says so; an emitter without a user row is named by email; other companies get 404', async () => {
    const forged = (await listAuditReviews(prisma, CO)).find((r) => r.observations === 'Forged review.')!;
    const report = await buildAuditReviewReport(prisma, toPdf, CO, forged.id, actor(E.noName));
    expect(report.review.intact).toBe(false);
    expect(renderedHtml[renderedHtml.length - 1]).toContain('<td class="alert">Alterada:');
    expect((await PDFDocument.load(report.bytes)).getAuthor()).toBe(E.noName);
    const entry = await prisma.sgcAuditLog.findFirst({ where: { id_company: CO, action: SGC_AUDIT_ACTIONS.auditReviewReportDownloaded }, orderBy: { id_audit_log: 'desc' } });
    expect(entry?.detail).toContain('Integridad: Alterada.');
    await expect(buildAuditReviewReport(prisma, toPdf, OTHER_CO, forged.id, actor(E.quality))).rejects.toMatchObject({ status: 404 });
    await expect(buildAuditReviewReport(prisma, toPdf, CO, 999_999_999, actor(E.quality))).rejects.toMatchObject({ status: 404 });
  });

  it(`after ${SGC_REAUTH_MAX_FAILURES} wrong passwords the signature is locked (429) even with the right one`, async () => {
    const raw = (password: string) => ({ periodFrom: '2026-11-01', periodTo: '2026-11-30', observations: 'Lockout check.', conclusion: 'Lockout check.', consentAccepted: true, password });
    for (let i = 0; i < SGC_REAUTH_MAX_FAILURES; i++) {
      await expect(signAuditReview(prisma, verifyPassword, CO, raw('wrong'), actor(E.locked), NOW)).rejects.toMatchObject({ status: 403 });
    }
    await expect(signAuditReview(prisma, verifyPassword, CO, raw(PASSWORD), actor(E.locked), NOW)).rejects.toMatchObject({ status: 429 });
  });

  it('invalid input is refused before any re-authentication', async () => {
    await expect(
      signAuditReview(prisma, verifyPassword, CO, { periodFrom: '2026-11-01', periodTo: '2099-01-01', observations: 'Future period.', conclusion: 'Future period.', consentAccepted: true, password: PASSWORD }, actor(E.quality), NOW)
    ).rejects.toThrow(/fecha futura/);
  });
});
