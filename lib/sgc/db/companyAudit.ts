import { Prisma } from '../../../app/generated/prisma';
import { getSgcAccessForUser } from '../access';
import { SGC_AUDIT_ACTIONS, writeSgcAudit } from '../audit';
import {
  SGC_AUDIT_TRAIL_EXPORT_MAX,
  auditEventsSha256,
  auditReviewSignatureHash,
  bogotaDayStart,
  validateAuditReviewInput,
  type SgcAuditReviewRecord,
  type SgcAuditTrailFilters,
  type SgcAuditTrailRow,
  isPlatformAdminRole,
} from '../auditTrail';
import { auditReviewReportFileName, auditReviewerRoleLabel, buildAuditReviewReportPdf } from '../auditReviewReport';
import { companyReportLogo } from '../companyLogo';
import type { SgcHtmlToPdf } from '../pdf/render';
import { auditValueChanges, auditValueFullJson } from '../auditValues';
import { SgcError } from '../errors';
import { SGC_SIGNATURE_CONSENT_VERSION } from '../signature/consent';
import { assertReauthNotLocked, type SgcPasswordVerifier } from '../signature/reauth';
import { formatBogotaDateTime } from '../watermark';
import type { SgcActor, SgcDb } from './catalogs';
import { withSgcAppLock } from './lock';
import { ensureConsent } from './signatures';
import { brandText } from '../../brand/config';

/**
 * COMPANY AUDIT TRAIL (COD-11): query of sgc.audit_log for a whole company and
 * the signed periodic review stored in sgc.audit_review (insert-only table
 * created by prisma/manual/2026-12-15-sgc-audit-review-*.sql, accessed with
 * parameterized raw SQL because it is not in schema.prisma).
 */

async function whereOf(db: SgcDb, idCompany: number, f: SgcAuditTrailFilters): Promise<Prisma.SgcAuditLogWhereInput> {
  const where: Prisma.SgcAuditLogWhereInput = { id_company: idCompany };
  if (f.from || f.toExclusive) where.occurred_at = { ...(f.from ? { gte: f.from } : {}), ...(f.toExclusive ? { lt: f.toExclusive } : {}) };
  if (f.user) where.actor_email = { contains: f.user };
  if (f.action) where.action = { startsWith: f.action };
  if (f.documentCode) {
    const docs = await db.sgcDocument.findMany({ where: { id_company: idCompany, code: { contains: f.documentCode } }, select: { id_document: true }, take: 500 });
    where.OR = [{ detail: { contains: f.documentCode } }, ...(docs.length ? [{ entity: 'document', entity_id: { in: docs.map((d) => String(d.id_document)) } }] : [])];
  }
  return where;
}

type AuditLogRow = {
  id_audit_log: bigint;
  occurred_at: Date;
  actor_email: string | null;
  action: string;
  entity: string;
  entity_id: string | null;
  ip: string | null;
  detail: string | null;
  before_json: string | null;
  after_json: string | null;
};

function toRow(l: AuditLogRow): SgcAuditTrailRow {
  const changes = auditValueChanges(l.before_json, l.after_json);
  return {
    id: l.id_audit_log.toString(),
    at: l.occurred_at.toISOString(),
    actor: l.actor_email,
    action: l.action,
    entity: l.entity,
    entityId: l.entity_id,
    ip: l.ip,
    detail: l.detail,
    before: changes.before,
    after: changes.after,
    beforeJson: auditValueFullJson(l.before_json),
    afterJson: auditValueFullJson(l.after_json),
  };
}

const ROW_SELECT = { id_audit_log: true, occurred_at: true, actor_email: true, action: true, entity: true, entity_id: true, ip: true, detail: true, before_json: true, after_json: true } as const;

/** One page of the company's audit trail (most recent first). The query itself is audited. */
export async function queryCompanyAudit(db: SgcDb, idCompany: number, filters: SgcAuditTrailFilters, page: number, pageSize: number, actor: SgcActor) {
  const where = await whereOf(db, idCompany, filters);
  const [total, logs] = await Promise.all([
    db.sgcAuditLog.count({ where }),
    db.sgcAuditLog.findMany({ where, orderBy: { id_audit_log: 'desc' }, skip: (page - 1) * pageSize, take: pageSize, select: ROW_SELECT }),
  ]);
  if (page === 1) {
    await writeSgcAudit(db, { idCompany, actorEmail: actor.email, action: SGC_AUDIT_ACTIONS.companyAuditQueried, entity: 'audit_log', entityId: idCompany, after: { filters, total }, detail: `Consulta del registro de auditoría de la empresa (${total} eventos).`, ip: actor.ip, userAgent: actor.userAgent });
  }
  return { total, page, pageSize, events: logs.map(toRow) };
}

/** All matching events for export (oldest first, capped). The export is audited. */
export async function exportCompanyAudit(db: SgcDb, idCompany: number, filters: SgcAuditTrailFilters, format: string, actor: SgcActor) {
  const where = await whereOf(db, idCompany, filters);
  const logs = await db.sgcAuditLog.findMany({ where, orderBy: { id_audit_log: 'desc' }, take: SGC_AUDIT_TRAIL_EXPORT_MAX, select: ROW_SELECT });
  const rows = logs.reverse().map(toRow);
  await writeSgcAudit(db, { idCompany, actorEmail: actor.email, action: SGC_AUDIT_ACTIONS.companyAuditQueried, entity: 'audit_log', entityId: idCompany, after: { filters, format, exported: rows.length }, detail: `Exportación del registro de auditoría de la empresa en ${format.toUpperCase()} (${rows.length} eventos).`, ip: actor.ip, userAgent: actor.userAgent });
  return { rows, truncated: rows.length >= SGC_AUDIT_TRAIL_EXPORT_MAX };
}

export interface SgcAuditReviewListItem {
  id: number;
  periodFrom: string;
  periodTo: string;
  reviewerEmail: string;
  reviewerName: string | null;
  observations: string;
  conclusion: string;
  eventsCount: number;
  eventsSha256: string;
  signatureHash: string;
  consentVersion: string;
  reviewedAt: string;
  intact: boolean;
}

interface ReviewDbRow {
  id_audit_review: number;
  id_company: number;
  period_from: Date;
  period_to: Date;
  reviewer_email: string;
  reviewer_name: string | null;
  observations: string;
  conclusion: string;
  events_count: number;
  events_sha256: string;
  consent_version: string;
  signature_hash: string;
  reviewed_at: Date;
}

const day = (d: Date) => d.toISOString().slice(0, 10);

const REVIEW_COLUMNS = Prisma.sql`id_audit_review, id_company, period_from, period_to, reviewer_email, reviewer_name, observations, conclusion,
           events_count, events_sha256, consent_version, signature_hash, reviewed_at`;

/** Maps a stored review and re-verifies it against its signature hash. */
function toReviewItem(r: ReviewDbRow): SgcAuditReviewListItem {
  const record: SgcAuditReviewRecord = {
    idCompany: r.id_company,
    periodFrom: day(r.period_from),
    periodTo: day(r.period_to),
    reviewerEmail: r.reviewer_email,
    reviewerName: r.reviewer_name,
    observations: r.observations,
    conclusion: r.conclusion,
    eventsCount: r.events_count,
    eventsSha256: r.events_sha256.trim(),
    consentVersion: r.consent_version,
    reviewedAt: r.reviewed_at.toISOString(),
  };
  return {
    id: r.id_audit_review,
    periodFrom: record.periodFrom,
    periodTo: record.periodTo,
    reviewerEmail: r.reviewer_email,
    reviewerName: r.reviewer_name,
    observations: r.observations,
    conclusion: r.conclusion,
    eventsCount: r.events_count,
    eventsSha256: record.eventsSha256,
    signatureHash: r.signature_hash.trim(),
    consentVersion: r.consent_version,
    reviewedAt: record.reviewedAt,
    intact: auditReviewSignatureHash(record) === r.signature_hash.trim(),
  };
}

/** Signed reviews of the company, most recent first, each re-verified against its hash. */
export async function listAuditReviews(db: SgcDb, idCompany: number): Promise<SgcAuditReviewListItem[]> {
  const rows = await db.$queryRaw<ReviewDbRow[]>`
    SELECT TOP 200 ${REVIEW_COLUMNS}
    FROM sgc.audit_review WHERE id_company = ${idCompany} ORDER BY reviewed_at DESC, id_audit_review DESC`;
  return rows.map(toReviewItem);
}

/**
 * PDF report ("acta") of one signed review of the company. The integrity is
 * verified again at emission time, and the download is recorded in
 * sgc.audit_log like the other exports.
 */
export async function buildAuditReviewReport(db: SgcDb, toPdf: SgcHtmlToPdf, idCompany: number, idReview: number, actor: SgcActor, now: Date = new Date()): Promise<{ bytes: Uint8Array; fileName: string; review: SgcAuditReviewListItem }> {
  const rows = await db.$queryRaw<ReviewDbRow[]>`
    SELECT ${REVIEW_COLUMNS}
    FROM sgc.audit_review WHERE id_company = ${idCompany} AND id_audit_review = ${idReview}`;
  if (!rows.length) throw new SgcError('Revisión no encontrada en esta empresa.', 404);
  const review = toReviewItem(rows[0]);
  const reviewer = review.reviewerEmail.trim().toLowerCase();
  const emitter = (actor.email ?? '').trim().toLowerCase();

  const [config, users, reviewerAccess, positions] = await Promise.all([
    db.sgcCompanyConfig.findUnique({ where: { id_company: idCompany }, select: { logo_data_url: true, company: { select: { company: true } } } }),
    db.user.findMany({ where: { email: { in: [...new Set([reviewer, emitter])] } }, select: { email: true, name: true, role: true } }),
    getSgcAccessForUser(db, reviewer),
    db.sgcCargoMember.findMany({ where: { id_company: idCompany, user_email: reviewer, is_active: true }, select: { id_cargo: true } }),
  ]);
  const userOf = (email: string) => users.find((u) => u.email.trim().toLowerCase() === email);
  const cargos = positions.length ? await db.cargo.findMany({ where: { id_cargo: { in: positions.map((p) => p.id_cargo) } }, orderBy: { nombre_normalizado: 'asc' }, select: { nombre_normalizado: true } }) : [];
  const companyName = config?.company.company.trim() || `Empresa ${idCompany}`;
  const emitterName = userOf(emitter)?.name;
  const emittedBy = emitterName ? `${emitterName} (${emitter})` : emitter;

  const bytes = await buildAuditReviewReportPdf({
    companyName,
    logoDataUrl: companyReportLogo(config?.logo_data_url, companyName),
    review,
    reviewerRole: auditReviewerRoleLabel(reviewerAccess.find((a) => a.idCompany === idCompany), isPlatformAdminRole(userOf(reviewer)?.role)),
    reviewerPositions: cargos.map((c) => c.nombre_normalizado),
    emittedAt: now,
    emittedBy,
  }, toPdf);
  const fileName = auditReviewReportFileName(review.id, now);
  await writeSgcAudit(db, {
    idCompany,
    actorEmail: actor.email,
    action: SGC_AUDIT_ACTIONS.auditReviewReportDownloaded,
    entity: 'audit_review',
    entityId: review.id,
    after: { format: 'pdf', fileName, emittedAt: now.toISOString(), intact: review.intact, signatureHash: review.signatureHash },
    detail: `Acta de la revisión firmada ${review.id} del registro de auditoría (${review.periodFrom} a ${review.periodTo}) descargada en PDF. Integridad: ${review.intact ? 'Íntegra' : 'Alterada'}.`,
    ip: actor.ip,
    userAgent: actor.userAgent,
  });
  return { bytes, fileName, review };
}

/**
 * Signs the periodic review of the audit trail. Same order as the SGC task
 * signature: validate, lockout by failed attempts, RE-AUTHENTICATE (failures
 * count in the same lockout), consent, then insert the review and its audit
 * entry in one transaction.
 */
export async function signAuditReview(db: SgcDb, verifyPassword: SgcPasswordVerifier, idCompany: number, raw: Record<string, unknown>, actor: SgcActor, now: Date = new Date()) {
  const email = (actor.email ?? '').trim().toLowerCase();
  const today = formatBogotaDateTime(now).slice(0, 10);
  const input = validateAuditReviewInput(raw, today);

  const ok = await withSgcAppLock(db, `sgc-reautenticacion-${email}`, { waitMs: 0, busyMessage: 'Hay otra firma suya en curso. Espere a que termine e intente de nuevo.', holdMs: 60_000 }, async (tx) => {
    await assertReauthNotLocked(tx, email, now);
    const valid = await verifyPassword(email, input.password);
    if (!valid) {
      await writeSgcAudit(tx, { idCompany, actorEmail: email, action: SGC_AUDIT_ACTIONS.firmaReautenticacionFallida, entity: 'audit_review', entityId: null, detail: `Reautenticación fallida al firmar la revisión del registro de auditoría (${input.periodFrom} a ${input.periodTo}). No se firmó.`, ip: actor.ip, userAgent: actor.userAgent });
    }
    return valid;
  });
  if (!ok) throw new SgcError(brandText('Contraseña incorrecta: no se firmó. Escriba su contraseña de SynerLink.'), 403);

  await ensureConsent(db, idCompany, actor, now);

  const from = bogotaDayStart(input.periodFrom)!;
  const toExclusive = new Date(bogotaDayStart(input.periodTo)!.getTime() + 24 * 60 * 60 * 1000);
  const events = await db.sgcAuditLog.findMany({ where: { id_company: idCompany, occurred_at: { gte: from, lt: toExclusive } }, orderBy: { id_audit_log: 'asc' }, select: { id_audit_log: true, occurred_at: true, actor_email: true, action: true } });
  const user = await db.user.findFirst({ where: { email: { equals: email } }, select: { name: true } });
  const record: SgcAuditReviewRecord = {
    idCompany,
    periodFrom: input.periodFrom,
    periodTo: input.periodTo,
    reviewerEmail: email,
    reviewerName: user?.name ?? null,
    observations: input.observations,
    conclusion: input.conclusion,
    eventsCount: events.length,
    eventsSha256: auditEventsSha256(events.map((e) => ({ id: e.id_audit_log.toString(), at: e.occurred_at.toISOString(), actor: e.actor_email, action: e.action }))),
    consentVersion: SGC_SIGNATURE_CONSENT_VERSION,
    reviewedAt: now.toISOString(),
  };
  const signatureHash = auditReviewSignatureHash(record);

  const id = await db.$transaction(async (tx) => {
    // OUTPUT INTO a table variable: a plain OUTPUT is not allowed on a table with triggers.
    const inserted = await tx.$queryRaw<{ id_audit_review: number }[]>`
      DECLARE @ids TABLE (id_audit_review INT);
      INSERT INTO sgc.audit_review (id_company, period_from, period_to, reviewer_email, reviewer_name, observations, conclusion,
                                    events_count, events_sha256, consent_version, signature_hash, reviewed_at, ip, user_agent)
      OUTPUT INSERTED.id_audit_review INTO @ids
      VALUES (${idCompany}, ${record.periodFrom}, ${record.periodTo}, ${record.reviewerEmail}, ${record.reviewerName}, ${record.observations}, ${record.conclusion},
              ${record.eventsCount}, ${record.eventsSha256}, ${record.consentVersion}, ${signatureHash}, ${now}, ${actor.ip ?? null}, ${actor.userAgent ?? null});
      SELECT id_audit_review FROM @ids;`;
    const newId = inserted[0].id_audit_review;
    await writeSgcAudit(tx, {
      idCompany,
      actorEmail: email,
      action: SGC_AUDIT_ACTIONS.auditReviewSigned,
      entity: 'audit_review',
      entityId: newId,
      after: { ...record, signatureHash },
      detail: `Revisión firmada del registro de auditoría del ${record.periodFrom} al ${record.periodTo} (${record.eventsCount} eventos). Conclusión: ${record.conclusion}`,
      ip: actor.ip,
      userAgent: actor.userAgent,
    });
    return newId;
  });
  return { id, signatureHash, eventsCount: record.eventsCount, reviewedAt: record.reviewedAt };
}
