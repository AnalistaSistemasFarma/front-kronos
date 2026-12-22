/**
 * FILE ORGANIZATION PROPOSALS (2026-12-22): an agent proposes folders and file moves in ONE proposal
 * and an owner or editor confirms it with one click in the Files tab. PURE rules (no I/O).
 *
 * An agent can only create folders and move files. It can never rename, replace or delete a file.
 */
import { CarpetaInvalida, conPadres, normalizarCarpeta } from './carpetas';

/** Moves run one by one against OneDrive while the person waits. */
export const MAX_PROPOSED_MOVES = 50;
export const MAX_PROPOSED_FOLDERS = 20;

export interface FileMove {
  idFile: number;
  /** Target folder; null = the root of the project. */
  folder: string | null;
}

export interface FilesOrganizePayload {
  kind: 'files_organize';
  folders: string[];
  moves: FileMove[];
}

export interface ProjectFileRef {
  id: number;
  fileName: string;
  folder: string | null;
}

type Check<T> = { ok: true; value: T } | { ok: false; error: string };

/** Shape check of `{ kind, folders?, moves? }`. The caller checks that the files belong to the project. */
export function validateFilesOrganize(raw: Record<string, unknown>): Check<FilesOrganizePayload> {
  const rawFolders = raw.folders ?? [];
  const rawMoves = raw.moves ?? [];
  if (!Array.isArray(rawFolders) || !Array.isArray(rawMoves)) return { ok: false, error: 'Las carpetas y los movimientos deben ser listas.' };
  if (rawFolders.length > MAX_PROPOSED_FOLDERS) return { ok: false, error: `Máximo ${MAX_PROPOSED_FOLDERS} carpetas por propuesta.` };
  if (rawMoves.length > MAX_PROPOSED_MOVES) return { ok: false, error: `Máximo ${MAX_PROPOSED_MOVES} archivos por propuesta.` };
  try {
    const folders: string[] = [];
    for (const f of rawFolders) {
      const path = normalizarCarpeta(f);
      if (!path) return { ok: false, error: 'Hay una carpeta sin nombre.' };
      if (!folders.some((x) => sameText(x, path))) folders.push(path);
    }
    const moves: FileMove[] = [];
    for (const m of rawMoves) {
      const move = (m && typeof m === 'object' ? m : {}) as Record<string, unknown>;
      const id = move.idFile;
      if (typeof id !== 'number' || !Number.isInteger(id) || id <= 0 || id >= 2_147_483_647) return { ok: false, error: 'Falta el número de un archivo.' };
      // An omitted folder is a mistake of the agent, not "the root".
      if (!('folder' in move)) return { ok: false, error: `Falta la carpeta destino del archivo #${id}.` };
      if (moves.some((x) => x.idFile === id)) return { ok: false, error: `El archivo #${id} está repetido.` };
      moves.push({ idFile: id, folder: normalizarCarpeta(move.folder) });
    }
    if (folders.length === 0 && moves.length === 0) return { ok: false, error: 'La propuesta no cambia nada.' };
    return { ok: true, value: { kind: 'files_organize', folders, moves } };
  } catch (error) {
    if (error instanceof CarpetaInvalida) return { ok: false, error: error.message };
    throw error;
  }
}

function sameText(a: string, b: string): boolean {
  return a.toLowerCase() === b.toLowerCase();
}

/** Reuses the spelling of the folders that already exist ("contratos/x" → "Contratos/x"). */
export function matchExistingFolder(path: string | null, existing: readonly string[]): string | null {
  if (!path) return null;
  const parents = conPadres(path);
  for (let i = parents.length - 1; i >= 0; i--) {
    const found = existing.find((e) => sameText(e, parents[i]));
    if (found) return found + path.slice(parents[i].length);
  }
  return path;
}

export interface FilePlan {
  /** Folders to create, parents not included. */
  newFolders: string[];
  /** Only the files that really change folder. */
  moves: { idFile: number; fileName: string; from: string | null; to: string | null }[];
  /** Files of the proposal that are no longer in the project. */
  missing: number[];
  /** Two files with the same name would end in the same folder. */
  collisions: { fileName: string; folder: string | null }[];
}

/** What the proposal does to the project AS IT IS NOW. */
export function planFileOrganization(p: FilesOrganizePayload, files: readonly ProjectFileRef[], existingFolders: readonly string[]): FilePlan {
  const byId = new Map(files.map((f) => [f.id, f]));
  const known = [...existingFolders];
  const newFolders: string[] = [];
  const resolve = (raw: string | null): string | null => {
    const path = matchExistingFolder(raw, known);
    if (path && !known.includes(path)) {
      known.push(...conPadres(path).filter((x) => !known.includes(x)));
      newFolders.push(path);
    }
    return path;
  };
  for (const f of p.folders) resolve(f);

  const moves: FilePlan['moves'] = [];
  const missing: number[] = [];
  for (const m of p.moves) {
    const file = byId.get(m.idFile);
    if (!file) {
      missing.push(m.idFile);
      continue;
    }
    const to = resolve(m.folder);
    if (to !== file.folder) moves.push({ idFile: file.id, fileName: file.fileName, from: file.folder, to });
  }

  // Same rule as a manual move (case-insensitive, like OneDrive): the name must be free in the target folder,
  // counting the files that are there now and the ones that arrive with this proposal.
  const target = new Map(moves.map((m) => [m.idFile, m.to]));
  const collisions = moves
    .filter((m) => files.some((f) => f.id !== m.idFile && sameText(f.fileName, m.fileName) && (f.folder === m.to || (target.has(f.id) && target.get(f.id) === m.to))))
    .map((m) => ({ fileName: m.fileName, folder: m.to }));
  return { newFolders, moves, missing, collisions };
}

/** Short text for the card, the chat and the audit. The card also lists every move. */
export function filesOrganizeSummary(p: FilesOrganizePayload): string {
  const parts: string[] = [];
  if (p.moves.length) {
    const targets = [...new Set(p.moves.map((m) => m.folder ?? 'la raíz'))];
    parts.push(`mover ${p.moves.length === 1 ? '1 archivo' : `${p.moves.length} archivos`} a ${targets.join(', ')}`);
  }
  const empty = p.folders.filter((f) => !p.moves.some((m) => m.folder && (sameText(m.folder, f) || m.folder.toLowerCase().startsWith(`${f.toLowerCase()}/`))));
  if (empty.length) parts.push(`crear ${empty.length === 1 ? 'la carpeta' : 'las carpetas'} ${empty.join(', ')}`);
  return `Organizar los archivos: ${parts.join('; ')}`;
}
