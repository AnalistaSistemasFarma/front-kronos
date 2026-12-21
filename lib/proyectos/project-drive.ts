import 'server-only';
/**
 * OneDrive side of RENAME and MOVE of the project files and folders (2026-12-21), through Microsoft Graph
 * with the application token. Only the server calls it.
 *
 * The project copy lives in CHAT-AGENTES/proyectos/<id>/<folder path> (see projectDriveSegments). Files
 * uploaded before 2026-12-21 sit in the project root folder of OneDrive whatever their folder: they move to
 * the right OneDrive folder the first time someone moves them. The database keeps the OneDrive item id, so
 * downloads never depend on the path.
 */
import { useGetMicrosoftToken as getMicrosoftToken } from '../../components/microsoft-365/useGetMicrosoftToken';
import { ensureOneDriveFolderPath } from '../onedrive/graphFolderUpload';
import { storedDriveName } from './file-names';

export class DriveError extends Error {
  constructor(
    message: string,
    public status: number
  ) {
    super(message);
  }
}

interface GraphItem {
  id: string;
  name: string;
  parentReference?: { id?: string };
  folder?: { childCount?: number };
}

/** Where a file was before a change, to put it back when the database step fails. */
export interface DrivePlace {
  name: string;
  parentId: string | null;
}

export type RelocateResult = { status: 'ok'; previous: DrivePlace } | { status: 'missing' };

export interface ProjectDrive {
  /** Renames the file item (display name `name`) and, when `segments` is not null, moves it to that folder. */
  relocateFile(itemId: string, target: { name: string; segments: string[] | null }): Promise<RelocateResult>;
  /** Puts a file item back where it was (best effort, used only when the database step failed). */
  restoreFile(itemId: string, previous: DrivePlace): Promise<void>;
  /** Renames the folder at `segments` (last segment) to `newName`. */
  renameFolder(segments: string[], newName: string): Promise<'ok' | 'missing' | 'conflict'>;
  /** Creates the folder (and its parents) when it does not exist. */
  ensureFolder(segments: string[]): Promise<void>;
  /** Deletes the folder only when it exists and is empty. */
  deleteFolderIfEmpty(segments: string[]): Promise<void>;
}

function graphBase(): string {
  const base = (process.env.MICROSOFTGRAPHUSERROUTE || '').toString();
  if (!base) throw new DriveError('MICROSOFTGRAPHUSERROUTE is not configured', 500);
  return base;
}

async function token(): Promise<string> {
  const t = await getMicrosoftToken();
  if (!t) throw new DriveError('No Microsoft Graph token', 502);
  return t;
}

function pathUrl(segments: string[]): string {
  return `${graphBase()}root:/${segments.map(encodeURIComponent).join('/')}`;
}

function itemUrl(itemId: string): string {
  return `${graphBase()}items/${encodeURIComponent(itemId)}`;
}

async function getJson(url: string, t: string): Promise<GraphItem | null> {
  const res = await fetch(url, { headers: { Authorization: `Bearer ${t}` }, cache: 'no-store' });
  if (res.status === 404) return null;
  if (!res.ok) throw new DriveError(`OneDrive answered HTTP ${res.status} reading an item`, res.status);
  return (await res.json()) as GraphItem;
}

/** PATCH of a driveItem that fails on a name conflict (HTTP 409) instead of renaming or replacing. */
async function patchItem(itemId: string, t: string, body: Record<string, unknown>): Promise<Response> {
  return fetch(`${itemUrl(itemId)}?@microsoft.graph.conflictBehavior=fail`, {
    method: 'PATCH',
    headers: { Authorization: `Bearer ${t}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

export const graphProjectDrive: ProjectDrive = {
  async relocateFile(itemId, target) {
    const t = await token();
    const current = await getJson(itemUrl(itemId), t);
    if (!current) return { status: 'missing' };
    const previous: DrivePlace = { name: current.name, parentId: current.parentReference?.id ?? null };
    const parentId = target.segments ? await ensureOneDriveFolderPath(t, target.segments) : null;
    const name = storedDriveName(target.name, current.name, globalThis.crypto.randomUUID());
    const body: Record<string, unknown> = {};
    if (name !== current.name) body.name = name;
    if (parentId && parentId !== previous.parentId) body.parentReference = { id: parentId };
    if (Object.keys(body).length === 0) return { status: 'ok', previous };

    let res = await patchItem(itemId, t, body);
    if (res.status === 409) {
      // Another item of the target folder already has that stored name: a new unique prefix avoids it.
      res = await patchItem(itemId, t, { ...body, name: storedDriveName(target.name, null, globalThis.crypto.randomUUID()) });
    }
    if (res.status === 404) return { status: 'missing' };
    if (!res.ok) throw new DriveError(`OneDrive answered HTTP ${res.status} updating the file`, res.status);
    return { status: 'ok', previous };
  },

  async restoreFile(itemId, previous) {
    try {
      const t = await token();
      const body: Record<string, unknown> = { name: previous.name };
      if (previous.parentId) body.parentReference = { id: previous.parentId };
      const res = await patchItem(itemId, t, body);
      if (!res.ok) console.error(`[projects/drive] could not restore item ${itemId} (HTTP ${res.status})`);
    } catch (error) {
      console.error(`[projects/drive] could not restore item ${itemId}:`, error);
    }
  },

  async renameFolder(segments, newName) {
    const t = await token();
    const folder = await getJson(pathUrl(segments), t);
    if (!folder) return 'missing';
    const res = await patchItem(folder.id, t, { name: newName });
    if (res.status === 409) return 'conflict';
    if (res.status === 404) return 'missing';
    if (!res.ok) throw new DriveError(`OneDrive answered HTTP ${res.status} renaming the folder`, res.status);
    return 'ok';
  },

  async ensureFolder(segments) {
    await ensureOneDriveFolderPath(await token(), segments);
  },

  async deleteFolderIfEmpty(segments) {
    const t = await token();
    const folder = await getJson(pathUrl(segments), t);
    if (!folder?.folder || (folder.folder.childCount ?? 1) !== 0) return;
    const res = await fetch(itemUrl(folder.id), { method: 'DELETE', headers: { Authorization: `Bearer ${t}` } });
    if (!res.ok && res.status !== 404) throw new DriveError(`OneDrive answered HTTP ${res.status} deleting the folder`, res.status);
  },
};
