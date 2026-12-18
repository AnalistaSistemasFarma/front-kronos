/**
 * MANUAL ORDER of the project files, data layer (2026-12-17). The rules live in ./file-order.
 * Tested against a real SQL Server in tests/integration/proyectos/file-order.integration.test.ts.
 */
import { prisma } from '../prisma';
import { capabilitiesFor } from '../chat/projects-rules';
import type { ProjectAccess, ProjectUser } from '../chat/projects';
import { ProyectoError } from './acciones';
import { registrarEvento } from './cronograma';
import { parseFileOrder, sameFileSet } from './file-order';

/**
 * Saves the full order of a project's files (owner or editor, never on an archived project).
 * `raw` is the request body `{ fileIds: number[] }` with EVERY file of the project: if the list does
 * not match the files that exist now (someone uploaded or removed one meanwhile) nothing changes and
 * the caller gets 409 so the page reloads. The change is written to the project audit (chat_project_event).
 */
export async function saveProjectFileOrder(user: ProjectUser, project: ProjectAccess, raw: unknown): Promise<{ saved: number }> {
  if (project.archived) throw new ProyectoError('El proyecto está archivado.', 409);
  if (!capabilitiesFor(project.role).contribute) throw new ProyectoError('Su rol en el proyecto no permite ordenar los archivos.', 403);
  const fileIds = parseFileOrder(raw);
  if (!fileIds) throw new ProyectoError('Envíe la lista completa de archivos del proyecto (fileIds).', 400);

  return prisma.$transaction(async (tx) => {
    const current = await tx.chatProjectFile.findMany({
      where: { id_project: project.idProject },
      select: { id_project_file: true },
    });
    if (!sameFileSet(fileIds, current.map((f) => f.id_project_file))) {
      throw new ProyectoError('Los archivos del proyecto cambiaron mientras los ordenaba. Recargue e intente de nuevo.', 409);
    }
    // One statement for the whole list: position i of the JSON array gets sort_order i + 1.
    // ANCHOR: only rows of THIS project are touched (anti-IDOR).
    const json = JSON.stringify(fileIds);
    const updated = await tx.$executeRaw`
      UPDATE f SET f.sort_order = CAST(j.[key] AS INT) + 1
      FROM dbo.chat_project_file AS f
      INNER JOIN OPENJSON(${json}) AS j ON f.id_project_file = CAST(j.[value] AS INT)
      WHERE f.id_project = ${project.idProject};`;
    if (updated !== fileIds.length) {
      throw new ProyectoError('No se pudo guardar el orden de los archivos. Recargue e intente de nuevo.', 409);
    }
    await registrarEvento(tx, {
      idProject: project.idProject,
      entity: 'file',
      idEntity: null,
      action: 'reorder',
      detail: `Ordenó los archivos del proyecto (${fileIds.length}).`,
      changes: { order: fileIds },
      idUser: user.id,
      via: 'web',
    });
    return { saved: updated };
  });
}

/** Highest sort_order of a project (null when it was never ordered). Used to put new uploads at the end. */
export async function maxFileSortOrder(idProject: number): Promise<number | null> {
  const r = await prisma.chatProjectFile.aggregate({ where: { id_project: idProject }, _max: { sort_order: true } });
  return r._max.sort_order ?? null;
}
