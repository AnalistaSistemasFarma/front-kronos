/**
 * Owner cap (2026-12-11, Nicolás Rivera, SynerLink conv 1 msgs 51099–51103): a person can own at
 * most MAX_OWNED_PROJECTS OPEN projects. Open = not archived and status not finished/cancelled
 * (lib/proyectos/schedule-rules.ts: isOpenProjectStatus; NULL or unknown status counts as open).
 * Finished projects do not wake agent sessions unless someone writes in them, so they do not count.
 *
 * Enforced in: POST /api/proyectos (create), PATCH /api/proyectos/[id] { archived: false } (restore)
 * and PATCH /api/proyectos/[id]/schedule (reopen: closed -> open status).
 */
import { prisma } from '../prisma';
import { MAX_OWNED_PROJECTS } from '../chat/projects-rules';
import { isOpenProjectStatus } from './schedule-rules';

/** Open, non-archived projects where the user is an owner (optionally excluding one project). */
export async function countOpenOwnedProjects(userId: string, excludeProjectId?: number): Promise<number> {
  const rows = await prisma.chatProject.findMany({
    where: {
      archived: false,
      members: { some: { id_user: userId, role: 'owner' } },
      ...(excludeProjectId !== undefined ? { NOT: { id_project: excludeProjectId } } : {}),
    },
    select: { status: true },
  });
  return rows.filter((r) => isOpenProjectStatus(r.status)).length;
}

export async function ownerAtCap(userId: string, excludeProjectId?: number): Promise<boolean> {
  return (await countOpenOwnedProjects(userId, excludeProjectId)) >= MAX_OWNED_PROJECTS;
}

/** True when ANY owner of the project already has the cap of open projects (not counting this one). */
export async function anyProjectOwnerAtCap(idProject: number): Promise<boolean> {
  const owners = await prisma.chatProjectMember.findMany({
    where: { id_project: idProject, role: 'owner' },
    select: { id_user: true },
  });
  for (const o of owners) {
    if (await ownerAtCap(o.id_user, idProject)) return true;
  }
  return false;
}
