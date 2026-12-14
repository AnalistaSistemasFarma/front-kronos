import { NextRequest } from 'next/server';
import { prisma } from '../../../../../lib/prisma';
import { badRequest, forbidden, jsonNoStore, readJsonBody, serverError } from '../../../../../lib/chat/http';
import { checkAdminPrivileges } from '../../../../../lib/access-control';
import { archivedProject, guardProject, notFoundProject } from '../../../../../lib/chat/projects-guard';
import { hoyBogota } from '../../../../../lib/proyectos/cronograma-rules';
import { hasScheduleFields, isClosedStatus, normalizeProjectSchedule } from '../../../../../lib/proyectos/schedule-rules';
import { normalizeProjectPriority, priorityFromDb, type ProjectPriority } from '../../../../../lib/proyectos/priority-rules';
import { OWNER_CAP_REOPEN_ERROR } from '../../../../../lib/chat/projects-rules';
import { anyProjectOwnerAtCap } from '../../../../../lib/proyectos/owner-cap';
import { saveProjectPriority, saveProjectSchedule, scheduleDtoOf, scheduleSelect, scheduleTasksByProject, scheduleValuesOf } from '../../../../../lib/proyectos/schedule';

export const dynamic = 'force-dynamic';

/**
 * Project schedule (2026-12-10): dates, status and manual progress of ONE project.
 *
 *   PATCH { startDate?, plannedEndDate?, actualEndDate?, status?, progressOverride?, priority? }
 *         Only the fields present change (lib/proyectos/schedule-rules.ts validates and merges).
 *         priority (2026-12-11): 'critical' | 'high' | 'medium' | 'low', or null to clear it
 *         (lib/proyectos/priority-rules.ts). A body with ONLY the priority keeps suggested dates
 *         suggested. Every change is audited in schedule_updated_by / schedule_updated_at.
 *         Answers { schedule } with the recomputed progress and health.
 *
 * SECURITY
 *   - Same door as the project (guardProject): only members see it; archived projects do not change.
 *   - Editing: the project OWNER or a SynerLink administrator (who must also be a member).
 */
type Ctx = { params: Promise<{ id: string }> };

export async function PATCH(request: NextRequest, { params }: Ctx) {
  try {
    const { id } = await params;
    const guard = await guardProject(id, { allowArchived: true });
    if ('response' in guard) return guard.response;
    if (guard.project.archived) return archivedProject();

    const isOwner = guard.project.role === 'owner';
    const isAdmin = isOwner ? false : await checkAdminPrivileges(guard.user.email).catch(() => false);
    if (!isOwner && !isAdmin) return forbidden('Solo el dueño del proyecto o la administración pueden cambiar sus fechas, su estado y su prioridad.');

    const payload = await readJsonBody(request);
    if (!payload) return badRequest('El cuerpo debe ser un objeto JSON.');

    // Priority (2026-12-11): present = change it (null clears it); absent = unchanged.
    const hasPriority = Object.prototype.hasOwnProperty.call(payload, 'priority');
    let priority: ProjectPriority | null | undefined;
    if (hasPriority) {
      const p = normalizeProjectPriority(payload.priority);
      if (!p.ok) return badRequest(p.error);
      priority = p.value;
    }
    const changesSchedule = hasScheduleFields(payload);
    if (!changesSchedule && !hasPriority) return badRequest('No hay nada que cambiar.');

    const row = await prisma.chatProject.findUnique({ where: { id_project: guard.project.idProject }, select: scheduleSelect });
    if (!row) return notFoundProject();
    const tasks = (await scheduleTasksByProject([guard.project.idProject])).get(guard.project.idProject) ?? [];
    const today = hoyBogota();
    const { values: base } = scheduleValuesOf(row, tasks);

    if (!changesSchedule) {
      await saveProjectPriority(guard.project.idProject, priority ?? null, guard.user.id);
      return jsonNoStore({ schedule: scheduleDtoOf({ ...row, priority: priority ?? null }, tasks, today) });
    }

    const v = normalizeProjectSchedule(payload, base, today);
    if (!v.ok) return badRequest(v.error);

    // Reopening (finished/cancelled -> open) adds the project back to its owner's cap of open projects.
    if (isClosedStatus(base.status) && !isClosedStatus(v.value.status) && (await anyProjectOwnerAtCap(guard.project.idProject))) {
      return jsonNoStore({ error: OWNER_CAP_REOPEN_ERROR }, { status: 409 });
    }

    await saveProjectSchedule(guard.project.idProject, v.value, guard.user.id, priority);
    const day = (iso: string | null) => (iso ? new Date(`${iso}T00:00:00Z`) : null);
    const saved = {
      ...row,
      start_date: day(v.value.startDate),
      planned_end_date: day(v.value.plannedEndDate),
      actual_end_date: day(v.value.actualEndDate),
      status: v.value.status,
      progress_override: v.value.progressOverride,
      dates_suggested: false,
      priority: priority !== undefined ? priority : priorityFromDb(row.priority),
    };
    return jsonNoStore({ schedule: scheduleDtoOf(saved, tasks, today) });
  } catch (error) {
    return serverError('PATCH /api/proyectos/[id]/schedule', error);
  }
}
