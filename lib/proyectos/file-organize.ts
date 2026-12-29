/**
 * FILE ORGANIZATION PROPOSALS (2026-12-22) — data layer. Pure rules: ./file-proposal-rules.
 * Every change goes through createProjectFolder / updateProjectFile, with the identity and role of the
 * person who confirms, so OneDrive, the audit and the permissions behave exactly like a manual move.
 */
import { prisma } from '../prisma';
import type { ProjectAccess, ProjectUser } from '../chat/projects';
import { ProyectoError } from './acciones';
import { createProjectFolder, updateProjectFile, type FileChangeOrigin } from './file-manage-db';
import { folderLabel } from './file-names';
import { planFileOrganization, type FilePlan, type FilesOrganizePayload } from './file-proposal-rules';
import { graphProjectDrive, type ProjectDrive } from './project-drive';

/** What each proposal would do to the files of the project right now (one read for all of them). */
export async function planFilesOrganize(idProject: number, payloads: readonly FilesOrganizePayload[]): Promise<FilePlan[]> {
  if (payloads.length === 0) return [];
  const [files, folders] = await Promise.all([
    prisma.chatProjectFile.findMany({ where: { id_project: idProject }, select: { id_project_file: true, file_name: true, folder_path: true } }),
    prisma.chatProjectFolder.findMany({ where: { id_project: idProject }, select: { path: true } }),
  ]);
  const refs = files.map((f) => ({ id: f.id_project_file, fileName: f.file_name, folder: f.folder_path ?? null }));
  const paths = [...new Set([...folders.map((f) => f.path), ...refs.map((f) => f.folder).filter((x): x is string => x !== null)])];
  return payloads.map((p) => planFileOrganization(p, refs, paths));
}

/** Why the plan cannot run, or null. */
export function planProblem(plan: FilePlan): string | null {
  const c = plan.collisions[0];
  if (c) return `Quedarían dos archivos llamados "${c.fileName}" en ${folderLabel(c.folder)}.`;
  return null;
}

/**
 * Runs a confirmed proposal. The plan is checked in full BEFORE the first change. If OneDrive fails halfway,
 * the files already moved stay where they are and the error says how many: confirming again only does the rest.
 */
export async function organizeProjectFiles(
  user: ProjectUser,
  project: ProjectAccess,
  payload: FilesOrganizePayload,
  origin: FileChangeOrigin,
  drive: ProjectDrive = graphProjectDrive
): Promise<string> {
  const [plan] = await planFilesOrganize(project.idProject, [payload]);
  const problem = planProblem(plan);
  if (problem) throw new ProyectoError(problem, 409);

  let moved = 0;
  try {
    for (const folder of plan.newFolders) await createProjectFolder(user, project, folder, drive, origin);
    for (const m of plan.moves) {
      await updateProjectFile(user, project, String(m.idFile), { folder: m.to }, drive, origin);
      moved++;
    }
  } catch (error) {
    if (moved === 0 || !(error instanceof ProyectoError)) throw error;
    throw new ProyectoError(`${error.message} Se movieron ${moved} de ${plan.moves.length} archivos; confirme de nuevo para mover los que faltan.`, error.status);
  }

  const done: string[] = [];
  if (plan.newFolders.length) done.push(plan.newFolders.length === 1 ? '1 carpeta creada' : `${plan.newFolders.length} carpetas creadas`);
  if (moved) done.push(moved === 1 ? '1 archivo movido' : `${moved} archivos movidos`);
  if (plan.missing.length) done.push(plan.missing.length === 1 ? '1 archivo ya no está en el proyecto' : `${plan.missing.length} archivos ya no están en el proyecto`);
  return done.length ? `${done.join(', ')}.` : 'Los archivos ya estaban así: no hubo cambios.';
}
