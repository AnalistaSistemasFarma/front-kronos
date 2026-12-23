/**
 * RENAME and MOVE of the project files, and the folder actions (2026-12-21). Data layer.
 * Requested by Nicolás Rivera (SynerLink prod conv. 1, msg 58354). Pure rules: ./file-names.
 *
 * PERMISSIONS (the real gate; the page only shows buttons): owner and editors (capabilities.contribute),
 * like the manual order. Readers get 403 and an archived project 409.
 *
 * ORDER OF THE STEPS: OneDrive first (external, not transactional), then the database in one transaction
 * with the audit row. When the database step fails, the OneDrive item goes back where it was (best effort).
 *
 * AUDIT: chat_project_event, entity 'file' (the CHECK already accepts it since 2026-12-17), actions
 * 'rename', 'move', 'folder_create', 'folder_rename' and 'folder_delete', with { field: [before, after] }.
 */
import type { Prisma } from '../../app/generated/prisma';
import { prisma } from '../prisma';
import { capabilitiesFor } from '../chat/projects-rules';
import type { ProjectAccess, ProjectUser } from '../chat/projects';
import { ProyectoError } from './acciones';
import { registrarEvento } from './cronograma';
import { CarpetaInvalida, carpetaPadre, estaDentro, nombreCarpeta, normalizarCarpeta } from './carpetas';
import { asegurarCarpetas, carpetaTieneArchivos, carpetasDentro } from './carpetas-db';
import { folderLabel, nameSuggestion, projectDriveSegments, replaceFolderPrefix, validateFileName, validateFolderName } from './file-names';
import { DriveError, graphProjectDrive, type ProjectDrive, type RelocateResult } from './project-drive';
import type { FileEventDto } from './tipos';

/** 409 for a name already used in the target folder; `suggestion` is a free name. */
export class FileNameTaken extends ProyectoError {
  constructor(
    message: string,
    public suggestion: string
  ) {
    super(message, 409);
  }
}

function assertCanModify(project: ProjectAccess): void {
  if (project.archived) throw new ProyectoError('El proyecto está archivado. Restáurelo para hacer cambios.', 409);
  if (!capabilitiesFor(project.role).contribute) throw new ProyectoError('Su rol en el proyecto solo permite ver los archivos.', 403);
}

function parseFolder(raw: unknown): string | null {
  try {
    return normalizarCarpeta(raw);
  } catch (error) {
    if (error instanceof CarpetaInvalida) throw new ProyectoError(error.message, 400);
    throw error;
  }
}

function driveFailed(error: unknown): ProyectoError {
  console.error('[projects/files] OneDrive step failed:', error);
  return new ProyectoError('No se pudo actualizar el archivo en OneDrive. Intente de nuevo en unos minutos.', 502);
}

function touchProject(tx: Prisma.TransactionClient, idProject: number) {
  // Changes the project "version": the bridge syncs the files again.
  return tx.chatProject.update({ where: { id_project: idProject }, data: { updated_at: new Date() } });
}

/** Who asked for the change: the page, or an agent proposal that a person confirmed. */
export interface FileChangeOrigin {
  via: 'web' | 'puente' | 'mcp';
  idAgent: number | null;
  /** Added to the audit detail, e.g. "propuesta #12 de Orus, confirmada". */
  note?: string;
}
const FROM_PAGE: FileChangeOrigin = { via: 'web', idAgent: null };
const withNote = (detail: string, origin: FileChangeOrigin) => (origin.note ? `${detail} (${origin.note})` : detail);

export interface FileChangeResult {
  id: number;
  fileName: string;
  folder: string | null;
  changed: boolean;
}

/**
 * PATCH of one file: `{ fileName }` renames it, `{ folder }` moves it ("" or null = the root); both at once
 * are allowed. A name already used in the target folder gives 409 with a suggestion.
 */
export async function updateProjectFile(
  user: ProjectUser,
  project: ProjectAccess,
  rawFileId: string,
  raw: unknown,
  drive: ProjectDrive = graphProjectDrive,
  origin: FileChangeOrigin = FROM_PAGE
): Promise<FileChangeResult> {
  assertCanModify(project);
  const idFile = Number.parseInt(rawFileId, 10);
  if (!Number.isInteger(idFile) || idFile <= 0 || String(idFile) !== rawFileId.trim()) throw new ProyectoError('Archivo no encontrado.', 404);
  const body = (raw && typeof raw === 'object' ? raw : {}) as { fileName?: unknown; folder?: unknown };
  const wantsRename = body.fileName !== undefined;
  const wantsMove = 'folder' in body;
  if (!wantsRename && !wantsMove) throw new ProyectoError('Envíe el nuevo nombre (fileName) o la carpeta destino (folder).', 400);

  // ANCHOR: the file must belong to THIS project (anti-IDOR).
  const file = await prisma.chatProjectFile.findFirst({
    where: { id_project_file: idFile, id_project: project.idProject },
    select: { id_project_file: true, file_name: true, folder_path: true, onedrive_item_id: true },
  });
  if (!file) throw new ProyectoError('Archivo no encontrado.', 404);

  let name = file.file_name;
  if (wantsRename) {
    const check = validateFileName(body.fileName, file.file_name);
    if (!check.ok) throw new ProyectoError(check.error, 400);
    name = check.name;
  }
  const folder = wantsMove ? parseFolder(body.folder ?? null) : (file.folder_path ?? null);
  const renamed = name !== file.file_name;
  const moved = folder !== (file.folder_path ?? null);
  if (!renamed && !moved) return { id: file.id_project_file, fileName: name, folder, changed: false };

  // Names must be unique inside the target folder (case-insensitive, like OneDrive).
  const neighbours = await prisma.chatProjectFile.findMany({
    where: { id_project: project.idProject, folder_path: folder, id_project_file: { not: file.id_project_file } },
    select: { file_name: true },
  });
  const suggestion = nameSuggestion(name, neighbours.map((n) => n.file_name));
  if (suggestion) {
    throw new FileNameTaken(`Ya existe un archivo llamado "${name}" en ${folder ? `la carpeta ${folder}` : 'la raíz del proyecto'}.`, suggestion);
  }

  let placed: RelocateResult = { status: 'missing' };
  if (file.onedrive_item_id) {
    try {
      placed = await drive.relocateFile(file.onedrive_item_id, { name, segments: moved ? projectDriveSegments(project.idProject, folder) : null });
    } catch (error) {
      throw driveFailed(error);
    }
    if (placed.status === 'missing') console.warn(`[projects/files] OneDrive item of file ${file.id_project_file} not found; only the database changes.`);
  }

  try {
    await prisma.$transaction(async (tx) => {
      if (moved) await asegurarCarpetas(tx, project.idProject, [folder], user.id);
      const max = moved ? (await tx.chatProjectFile.aggregate({ where: { id_project: project.idProject }, _max: { sort_order: true } }))._max.sort_order : null;
      await tx.chatProjectFile.update({
        where: { id_project_file: file.id_project_file },
        // A moved file goes to the end of its new folder when the project has a manual order.
        data: { file_name: name, folder_path: folder, ...(moved && max !== null && max !== undefined ? { sort_order: max + 1 } : {}) },
      });
      if (renamed) {
        await registrarEvento(tx, {
          idProject: project.idProject,
          entity: 'file',
          idEntity: file.id_project_file,
          action: 'rename',
          detail: `Cambió el nombre del archivo "${file.file_name}" a "${name}".`,
          changes: { fileName: [file.file_name, name] },
          idUser: user.id,
          idAgent: origin.idAgent,
          via: origin.via,
        });
      }
      if (moved) {
        await registrarEvento(tx, {
          idProject: project.idProject,
          entity: 'file',
          idEntity: file.id_project_file,
          action: 'move',
          detail: withNote(`Movió el archivo "${name}" de ${folderLabel(file.folder_path)} a ${folderLabel(folder)}.`, origin),
          changes: { folder: [file.folder_path ?? null, folder] },
          idUser: user.id,
          idAgent: origin.idAgent,
          via: origin.via,
        });
      }
      await touchProject(tx, project.idProject);
    });
  } catch (error) {
    if (file.onedrive_item_id && placed.status === 'ok') await drive.restoreFile(file.onedrive_item_id, placed.previous);
    throw error;
  }
  return { id: file.id_project_file, fileName: name, folder, changed: true };
}

/* ───────────────────────────── Folders ───────────────────────────── */

/** Creates a folder (and its parents). 409 when it already exists. */
export async function createProjectFolder(
  user: ProjectUser,
  project: ProjectAccess,
  rawPath: unknown,
  drive: ProjectDrive = graphProjectDrive,
  origin: FileChangeOrigin = FROM_PAGE
): Promise<{ path: string }> {
  assertCanModify(project);
  const path = parseFolder(rawPath);
  if (!path) throw new ProyectoError('Escriba el nombre de la carpeta.', 400);
  await prisma.$transaction(async (tx) => {
    const created = await asegurarCarpetas(tx, project.idProject, [path], user.id);
    if (created === 0) throw new ProyectoError('Esa carpeta ya existe.', 409);
    await registrarEvento(tx, {
      idProject: project.idProject,
      entity: 'file',
      idEntity: null,
      action: 'folder_create',
      detail: withNote(`Creó la carpeta ${path}.`, origin),
      changes: { folder: [null, path] },
      idUser: user.id,
      idAgent: origin.idAgent,
      via: origin.via,
    });
    await touchProject(tx, project.idProject);
  });
  // The OneDrive folder is a mirror: if it fails now, the first file moved there creates it.
  await drive.ensureFolder(projectDriveSegments(project.idProject, path)).catch((error) => console.warn('[projects/files] could not create the OneDrive folder:', error));
  return { path };
}

/** Removes an EMPTY folder (no files in it or in its subfolders) and its empty subfolders. */
export async function deleteProjectFolder(user: ProjectUser, project: ProjectAccess, rawPath: unknown, drive: ProjectDrive = graphProjectDrive): Promise<{ removed: true }> {
  assertCanModify(project);
  const path = parseFolder(rawPath);
  if (!path) throw new ProyectoError('Escriba el nombre de la carpeta.', 400);
  const folder = await prisma.chatProjectFolder.findUnique({ where: { id_project_path: { id_project: project.idProject, path } } });
  if (!folder) throw new ProyectoError('Carpeta no encontrada.', 404);
  if (await carpetaTieneArchivos(prisma, project.idProject, path)) {
    throw new ProyectoError('La carpeta tiene archivos: muévalos o quítelos antes de quitar la carpeta.', 409);
  }
  const ids = await carpetasDentro(prisma, project.idProject, path);
  await prisma.$transaction(async (tx) => {
    await tx.chatProjectFolder.deleteMany({ where: { id_project: project.idProject, id_project_folder: { in: ids } } });
    await registrarEvento(tx, {
      idProject: project.idProject,
      entity: 'file',
      idEntity: null,
      action: 'folder_delete',
      detail: `Quitó la carpeta ${path}.`,
      changes: { folder: [path, null] },
      idUser: user.id,
      via: 'web',
    });
    await touchProject(tx, project.idProject);
  });
  await drive.deleteFolderIfEmpty(projectDriveSegments(project.idProject, path)).catch((error) => console.warn('[projects/files] could not remove the OneDrive folder:', error));
  return { removed: true };
}

/**
 * Renames a folder (its last segment). Its subfolders and files follow it. 409 when a folder with the new
 * name already exists next to it.
 */
export async function renameProjectFolder(
  user: ProjectUser,
  project: ProjectAccess,
  raw: unknown,
  drive: ProjectDrive = graphProjectDrive
): Promise<{ path: string; changed: boolean }> {
  assertCanModify(project);
  const body = (raw && typeof raw === 'object' ? raw : {}) as { path?: unknown; name?: unknown };
  const from = parseFolder(body.path ?? null);
  if (!from) throw new ProyectoError('Indique la carpeta que quiere renombrar.', 400);
  const check = validateFolderName(body.name);
  if (!check.ok) throw new ProyectoError(check.error, 400);
  const parent = carpetaPadre(from);
  const to = parseFolder(parent ? `${parent}/${check.name}` : check.name) as string;
  if (to === from) return { path: from, changed: false };

  const folders = await prisma.chatProjectFolder.findMany({ where: { id_project: project.idProject }, select: { id_project_folder: true, path: true } });
  if (!folders.some((f) => f.path === from)) throw new ProyectoError('Carpeta no encontrada.', 404);
  const taken = folders.some((f) => f.path.toLowerCase() === to.toLowerCase() && !estaDentro(f.path, from));
  if (taken) throw new ProyectoError(`Ya existe una carpeta llamada "${check.name}" en ese lugar.`, 409);

  // Files inside the folder (or its subfolders). Filtered here and not with LIKE: "_" and "%" are wildcards.
  const files = (
    await prisma.chatProjectFile.findMany({
      where: { id_project: project.idProject, folder_path: { not: null } },
      select: { id_project_file: true, file_name: true, folder_path: true, onedrive_item_id: true },
    })
  ).filter((f) => estaDentro(f.folder_path, from));

  // OneDrive: rename the mirror folder. When a folder with that name is already there (or the names collapse
  // after removing the characters OneDrive rejects), each file is moved to the new folder instead.
  const oldSegments = projectDriveSegments(project.idProject, from);
  const newSegmentName = projectDriveSegments(project.idProject, to).at(-1) as string;
  let folderRenamed = false;
  try {
    if (oldSegments.at(-1) !== newSegmentName) {
      const r = await drive.renameFolder(oldSegments, newSegmentName);
      folderRenamed = r === 'ok';
      if (r === 'conflict') {
        for (const f of files) {
          if (!f.onedrive_item_id) continue;
          const target = replaceFolderPrefix(f.folder_path, from, to);
          await drive.relocateFile(f.onedrive_item_id, { name: f.file_name, segments: projectDriveSegments(project.idProject, target) });
        }
      }
    }
  } catch (error) {
    throw driveFailed(error);
  }

  try {
    await prisma.$transaction(async (tx) => {
      for (const f of folders) {
        const next = replaceFolderPrefix(f.path, from, to);
        if (next !== null) await tx.chatProjectFolder.update({ where: { id_project_folder: f.id_project_folder }, data: { path: next } });
      }
      for (const old of new Set(files.map((f) => f.folder_path as string))) {
        await tx.chatProjectFile.updateMany({ where: { id_project: project.idProject, folder_path: old }, data: { folder_path: replaceFolderPrefix(old, from, to) } });
      }
      await registrarEvento(tx, {
        idProject: project.idProject,
        entity: 'file',
        idEntity: null,
        action: 'folder_rename',
        detail: `Cambió el nombre de la carpeta ${from} a ${nombreCarpeta(to)} (${files.length} archivo(s) dentro).`,
        changes: { folder: [from, to] },
        idUser: user.id,
        via: 'web',
      });
      await touchProject(tx, project.idProject);
    });
  } catch (error) {
    if (folderRenamed) {
      const back = oldSegments.at(-1) as string;
      await drive.renameFolder([...oldSegments.slice(0, -1), newSegmentName], back).catch((e) => console.error('[projects/files] could not restore the OneDrive folder name:', e));
    }
    throw error;
  }
  return { path: to, changed: true };
}

/* ───────────────────────────── History ───────────────────────────── */

const ACTION_LABELS: Record<string, string> = {
  rename: 'Cambio de nombre',
  move: 'Movimiento',
  reorder: 'Orden',
  folder_create: 'Carpeta creada',
  folder_rename: 'Carpeta renombrada',
  folder_delete: 'Carpeta quitada',
};

/** Latest changes of the project files (rename, move, order, folders), newest first. Any member. */
export async function projectFileHistory(project: ProjectAccess, take = 50): Promise<FileEventDto[]> {
  const rows = await prisma.chatProjectEvent.findMany({
    where: { id_project: project.idProject, entity: 'file' },
    orderBy: { id_event: 'desc' },
    take,
    select: { id_event: true, action: true, detail: true, id_user: true, via: true, created_at: true },
  });
  const ids = [...new Set(rows.map((r) => r.id_user).filter((x): x is string => Boolean(x)))];
  const users = ids.length ? await prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } }) : [];
  const names = new Map(users.map((u) => [u.id, u.name ?? 'Sin nombre']));
  return rows.map((r) => ({
    id: r.id_event,
    action: r.action,
    actionLabel: ACTION_LABELS[r.action] ?? r.action,
    detail: r.detail,
    by: r.id_user ? (names.get(r.id_user) ?? 'Persona retirada') : null,
    via: r.via,
    at: r.created_at.toISOString(),
  }));
}

export { DriveError };
