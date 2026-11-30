import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { courseProgress, enrollInLinkedCourse } from '../db/trainingCourse';

/** SGC training with a Formación course (2026-11-26, Calidad OLP). */
function fakeDb(linked: boolean) {
  const enrolled = [{ course_id: 5, student_email: 'ya@olp.com' }];
  return {
    enrolled,
    sgcRequest: { findUnique: vi.fn(async () => ({ tasks: [{ id_task: 1, taskDef: { role: 'material' } }] })) },
    sgcTraining: { findFirst: vi.fn(async () => ({ id_training: 9 })), findUnique: vi.fn(async () => ({ id_training: 9 })) },
    sgcTrainingCourse: { findUnique: vi.fn(async () => (linked ? { id_training: 9, course_id: 5 } : null)) },
    portalCourse: { findUnique: vi.fn(async () => ({ id: 5, title: 'Sanitización de equipos' })) },
    portalCourseEnrollment: {
      findMany: vi.fn(async ({ where }: { where: { student_email: { in: string[] } } }) => enrolled.filter((e) => where.student_email.in.includes(e.student_email))),
      createMany: vi.fn(async ({ data }: { data: { course_id: number; student_email: string }[] }) => (enrolled.push(...data), { count: data.length })),
    },
    portalCourseMaterial: { findMany: vi.fn(async () => [{ id: 1 }, { id: 2 }, { id: 3 }, { id: 4 }]) },
    portalMaterialProgress: { findMany: vi.fn(async () => [{ student_email: 'A@olp.com' }, { student_email: 'a@olp.com' }, { student_email: 'b@olp.com' }]) },
    portalCertificate: { findMany: vi.fn(async () => [{ student_email: 'a@olp.com' }]) },
  };
}

describe('SGC · training with a Formación course', () => {
  it('the dissemination readers are enrolled in the linked course without duplicates; without a course nobody is enrolled', async () => {
    const db = fakeDb(true);
    expect(await enrollInLinkedCourse(db as never, 1, ['Nuevo@OLP.com', 'ya@olp.com', 'nuevo@olp.com', 'sin-arroba'])).toBe(1);
    expect(db.enrolled.map((e) => e.student_email)).toEqual(['ya@olp.com', 'nuevo@olp.com']);
    expect(await enrollInLinkedCourse(fakeDb(false) as never, 1, ['x@olp.com'])).toBe(0);
  });

  it('progress = completed materials / total; certificate per person', async () => {
    const p = await courseProgress(fakeDb(true) as never, 5, ['a@olp.com', 'b@olp.com', 'c@olp.com']);
    expect(Object.fromEntries(p)).toEqual({ 'a@olp.com': { pct: 50, certified: true }, 'b@olp.com': { pct: 25, certified: false }, 'c@olp.com': { pct: 0, certified: false } });
  });

  it('SQL: table in dbo (outside the validated schema), same block, guard and rollback behind a flag', () => {
    const root = path.resolve(__dirname, '../../..');
    const read = (p: string) => readFileSync(path.join(root, p), 'utf8');
    const ddlBlock = (s: string) => s.slice(s.indexOf('SET XACT_ABORT ON;'), s.indexOf('/* DDL-BLOCK-END */'));
    const migration = read('prisma/migrations/20261126180000_training_course_link/migration.sql');
    const prod = read('prisma/manual/2026-11-26-sgc-training-course-PROD.sql');
    expect(ddlBlock(prod)).toBe(ddlBlock(migration));
    expect(ddlBlock(read('prisma/manual/2026-11-26-sgc-training-course-TEST.sql'))).toBe(ddlBlock(migration));
    expect(ddlBlock(migration)).not.toMatch(/\[sgc\]\.|\bsgc\./);
    expect(prod.indexOf("DB_NAME() <> N'KRONOSDB'")).toBeLessThan(prod.indexOf('SET XACT_ABORT ON;'));
    expect(read('prisma/manual/2026-11-26-sgc-training-course-rollback.sql')).toContain("SESSION_CONTEXT(N'sgc_training_course_rollback_accepts_loss')");
  });
});
