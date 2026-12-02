import type { Prisma } from '../../../app/generated/prisma';
import { SGC_AUDIT_ACTIONS, writeSgcAudit } from '../audit';
import { SgcError } from '../errors';
import type { SgcCompanyAccess } from '../permissions';
import type { SgcActor, SgcDb } from './catalogs';
import { assertTrainingManager, openTrainingTask, trainingOfRequest, trainingScopeEmails } from './training';

/**
 * SGC TRAINING WITH A FORMACIÓN COURSE (2026-11-26; meeting of Nicolás Rivera with Juan Mora on 2026-11-23: the course
 * is set up first in Formación and then chosen in the document request). Whoever manages the training chooses an ACTIVE
 * Formación course (of the company or of GSS); the people in the dissemination are ENROLLED in the course (also those
 * added later), and their progress and certificate show in the request's training.
 * The link lives in dbo.sgc_training_course: the validated `sgc` schema does not change.
 */

type Tx = Prisma.TransactionClient;
type Db = SgcDb | Tx;
const lower = (e: string | null | undefined) => (e ?? '').trim().toLowerCase();

export interface CourseOption {
  id: number;
  title: string;
}

/** Courses that can be chosen: active, not deleted, of the request's company or of GSS (no owner company). */
export async function availableCourses(db: Db, idCompany: number): Promise<CourseOption[]> {
  const rows = await db.portalCourse.findMany({
    where: { active: true, eliminado_at: null, OR: [{ id_company_owner: idCompany }, { id_company_owner: null }] },
    select: { id: true, title: true },
    orderBy: { title: 'asc' },
    take: 500,
  });
  return rows;
}

export async function linkedCourseOfRequest(db: Db, idRequest: number): Promise<{ idTraining: number; course: CourseOption } | null> {
  const t = await trainingOfRequest(db, idRequest);
  if (!t) return null;
  const link = await db.sgcTrainingCourse.findUnique({ where: { id_training: t.id_training } });
  if (!link) return null;
  const c = await db.portalCourse.findUnique({ where: { id: link.course_id }, select: { id: true, title: true } });
  return c ? { idTraining: t.id_training, course: c } : null;
}

/** Enrolls in the course linked to the request's training (no duplicate enrollments). Returns how many it created. */
export async function enrollInLinkedCourse(db: Db, idRequest: number, emails: readonly string[]): Promise<number> {
  const linked = await linkedCourseOfRequest(db, idRequest);
  const list = [...new Set(emails.map(lower).filter((e) => e.includes('@')))];
  if (!linked || !list.length) return 0;
  // SQL Server: Prisma has no skipDuplicates; existing enrollments are skipped.
  const have = new Set((await db.portalCourseEnrollment.findMany({ where: { course_id: linked.course.id, student_email: { in: list } }, select: { student_email: true } })).map((x) => lower(x.student_email)));
  const missing = list.filter((e) => !have.has(e));
  if (!missing.length) return 0;
  const r = await db.portalCourseEnrollment.createMany({ data: missing.map((e) => ({ course_id: linked.course.id, student_email: e })) });
  return r.count;
}

/** Chooses (or removes, with null) the training's Formación course; enrolls whoever is already in the dissemination. */
export async function setTrainingCourse(db: SgcDb, access: SgcCompanyAccess, idRequest: number, rawCourseId: unknown, actor: SgcActor) {
  const { request, task } = await openTrainingTask(db, idRequest);
  if (access.idCompany !== request.id_company) throw new SgcError('Solicitud no encontrada.', 404);
  assertTrainingManager(access, task, actor.email, 'elige el curso de Formación');
  if (request.status !== 'abierta' || !task || task.status !== 'abierta') throw new SgcError('La solicitud no está en el paso de capacitación.', 409);
  const t = await trainingOfRequest(db, idRequest);
  if (!t) throw new SgcError('Registre primero la capacitación (título y evaluación) y después elija el curso de Formación.', 409);
  const courseId = rawCourseId === null || rawCourseId === undefined || rawCourseId === '' ? null : Number(rawCourseId);
  const me = lower(actor.email);
  if (courseId === null) {
    await db.sgcTrainingCourse.deleteMany({ where: { id_training: t.id_training } });
    await writeSgcAudit(db, { idCompany: request.id_company, actorEmail: me, action: SGC_AUDIT_ACTIONS.capacitacionRegistrada, entity: 'training', entityId: t.id_training, before: null, after: { trainingCourse: null }, ip: actor.ip, userAgent: actor.userAgent });
    return { courseId: null, enrolled: 0 };
  }
  const ok = (await availableCourses(db, request.id_company)).find((c) => c.id === courseId);
  if (!ok) throw new SgcError('El curso no está activo en Formación o no es de esta empresa.', 400);
  await db.sgcTrainingCourse.upsert({ where: { id_training: t.id_training }, create: { id_training: t.id_training, course_id: courseId, linked_by: me }, update: { course_id: courseId, linked_by: me, linked_at: new Date() } });
  const enrolled = await enrollInLinkedCourse(db, idRequest, await trainingScopeEmails(db, idRequest));
  await writeSgcAudit(db, { idCompany: request.id_company, actorEmail: me, action: SGC_AUDIT_ACTIONS.capacitacionRegistrada, entity: 'training', entityId: t.id_training, before: null, after: { trainingCourse: { id: ok.id, title: ok.title }, enrolled }, ip: actor.ip, userAgent: actor.userAgent });
  return { courseId, enrolled };
}

/** Progress (% of completed materials) and certificate of each person in the linked course. */
export async function courseProgress(db: Db, courseId: number, emails: readonly string[]): Promise<Map<string, { pct: number; certified: boolean }>> {
  const out = new Map<string, { pct: number; certified: boolean }>();
  const list = [...new Set(emails.map(lower))];
  if (!list.length) return out;
  const materials = await db.portalCourseMaterial.findMany({ where: { course_id: courseId }, select: { id: true } });
  const ids = materials.map((m) => m.id);
  const done = ids.length ? await db.portalMaterialProgress.findMany({ where: { material_id: { in: ids }, student_email: { in: list } }, select: { student_email: true } }) : [];
  const certs = await db.portalCertificate.findMany({ where: { course_id: courseId, student_email: { in: list } }, select: { student_email: true } });
  const count = new Map<string, number>();
  for (const d of done) count.set(lower(d.student_email), (count.get(lower(d.student_email)) ?? 0) + 1);
  const certified = new Set(certs.map((c) => lower(c.student_email)));
  for (const e of list) out.set(e, { pct: ids.length ? Math.round(((count.get(e) ?? 0) / ids.length) * 100) : 0, certified: certified.has(e) });
  return out;
}
