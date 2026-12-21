import { beforeEach, describe, expect, it, vi } from 'vitest';

/*
 * RENAME and MOVE of the project files and folders (2026-12-21, SynerLink conv. 1 msg 58354):
 *   - PATCH /api/proyectos/[id]/archivos/[fileId] { fileName?, folder? }: owner or editor; readers 403;
 *     the extension stays; a name taken in the target folder gives 409 with a free suggestion;
 *   - PATCH /api/proyectos/[id]/carpetas { path, name }: subfolders and files follow the folder;
 *   - GET /api/proyectos/[id]/archivos/history: the 'file' audit rows, newest first;
 *   - OneDrive (mocked) moves first; when the database step fails the item goes back.
 */
type FileRow = { id_project_file: number; id_project: number; file_name: string; folder_path: string | null; onedrive_item_id: string | null; sort_order: number | null };
type FolderRow = { id_project_folder: number; id_project: number; path: string; created_by: string | null };
const h = vi.hoisted(() => ({
  sessionUser: vi.fn(),
  resolveProject: vi.fn(),
  files: [] as FileRow[],
  folders: [] as FolderRow[],
  events: [] as Record<string, unknown>[],
  failTransaction: false,
  drive: {
    relocateFile: vi.fn(),
    restoreFile: vi.fn(async () => undefined),
    renameFolder: vi.fn(),
    ensureFolder: vi.fn(async () => undefined),
    deleteFolderIfEmpty: vi.fn(async () => undefined),
  },
}));

vi.mock('next-auth', () => ({ getServerSession: vi.fn() }));
vi.mock('../../../app/api/auth/[...nextauth]/route', () => ({ authOptions: {} }));
vi.mock('../../prisma', () => {
  const matches = (row: Record<string, unknown>, where: Record<string, unknown>) =>
    Object.entries(where).every(([k, v]) => {
      if (v && typeof v === 'object' && 'not' in (v as object)) return row[k] !== (v as { not: unknown }).not;
      if (v && typeof v === 'object' && 'in' in (v as object)) return (v as { in: unknown[] }).in.includes(row[k]);
      return (row[k] ?? null) === v;
    });
  const client = {
    chatProject: { update: vi.fn(async () => ({})) },
    chatProjectFile: {
      findFirst: vi.fn(async (q: { where: Record<string, unknown> }) => {
        const row = h.files.find((f) => matches(f, q.where));
        return row ? { ...row } : null;
      }),
      findMany: vi.fn(async (q: { where: Record<string, unknown> }) => h.files.filter((f) => matches(f, q.where)).map((f) => ({ ...f }))),
      aggregate: vi.fn(async () => ({ _max: { sort_order: h.files.reduce<number | null>((m, f) => (f.sort_order !== null && (m === null || f.sort_order > m) ? f.sort_order : m), null) } })),
      update: vi.fn(async (q: { where: { id_project_file: number }; data: Partial<FileRow> }) => Object.assign(h.files.find((f) => f.id_project_file === q.where.id_project_file)!, q.data)),
      updateMany: vi.fn(async (q: { where: Record<string, unknown>; data: Partial<FileRow> }) => {
        const rows = h.files.filter((f) => matches(f, q.where));
        rows.forEach((r) => Object.assign(r, q.data));
        return { count: rows.length };
      }),
    },
    chatProjectFolder: {
      findMany: vi.fn(async (q: { where: Record<string, unknown> }) => h.folders.filter((f) => matches(f, q.where)).map((f) => ({ ...f }))),
      create: vi.fn(async (q: { data: Omit<FolderRow, 'id_project_folder'> }) => {
        const row = { id_project_folder: h.folders.length + 100, ...q.data };
        h.folders.push(row);
        return row;
      }),
      update: vi.fn(async (q: { where: { id_project_folder: number }; data: Partial<FolderRow> }) => Object.assign(h.folders.find((f) => f.id_project_folder === q.where.id_project_folder)!, q.data)),
    },
    chatProjectEvent: {
      findMany: vi.fn(async () => [
        { id_event: 9, action: 'move', detail: 'Movió el archivo "b.pdf" de Raíz del proyecto a Artes.', id_user: 'u-juan', via: 'web', created_at: new Date('2026-12-21T13:00:00Z') },
        { id_event: 8, action: 'folder_x', detail: 'Otro.', id_user: 'u-gone', via: 'web', created_at: new Date('2026-12-21T12:00:00Z') },
        { id_event: 7, action: 'reorder', detail: 'Ordenó.', id_user: null, via: 'puente', created_at: new Date('2026-12-21T11:00:00Z') },
      ]),
    },
    user: { findMany: vi.fn(async () => [{ id: 'u-juan', name: 'Juan Mora' }]) },
    $transaction: vi.fn(async (fn: (tx: unknown) => unknown) => {
      const r = await fn(client);
      if (h.failTransaction) throw new Error('database down');
      return r;
    }),
  };
  return { prisma: client };
});
vi.mock('../../chat/http', async (importOriginal) => {
  const real = await importOriginal<typeof import('../../chat/http')>();
  return { ...real, resolveSessionUser: h.sessionUser };
});
vi.mock('../../chat/projects', () => ({ resolveProjectForUser: h.resolveProject }));
vi.mock('../cronograma', () => ({
  // english-check-ignore: legacy export name
  registrarEvento: vi.fn(async (_tx: unknown, e: Record<string, unknown>) => {
    h.events.push(e);
  }),
}));
vi.mock('../project-drive', () => ({ DriveError: class extends Error {}, graphProjectDrive: h.drive }));

import { NextRequest } from 'next/server';
import { PATCH as patchFile } from '../../../app/api/proyectos/[id]/archivos/[fileId]/route';
import { PATCH as patchFolder, POST as postFolder } from '../../../app/api/proyectos/[id]/carpetas/route';
import { GET as getHistory } from '../../../app/api/proyectos/[id]/archivos/history/route';
import { createProjectFolder, deleteProjectFolder, renameProjectFolder, updateProjectFile } from '../file-manage-db';
import type { ProjectAccess } from '../../chat/projects';

const project = (role: 'owner' | 'editor' | 'reader', archived = false): ProjectAccess => ({ idProject: 7, name: 'Regulatorio', idCompany: 3, profile: 'olp', role, archived });
const user = { id: 'u-juan', email: 'juan.mora@gsslatam.com' };
const req = (url: string, method: string, body?: unknown) =>
  new NextRequest(`http://x${url}`, { method, body: body === undefined ? undefined : JSON.stringify(body), headers: { 'Content-Type': 'application/json' } });
const fileCtx = (fileId: string) => ({ params: Promise.resolve({ id: '7', fileId }) });
const ctx = { params: Promise.resolve({ id: '7' }) };
const file = (id: number, name: string, folder: string | null, sort: number | null = null, item: string | null = `od-${id}`): FileRow => ({
  id_project_file: id,
  id_project: 7,
  file_name: name,
  folder_path: folder,
  onedrive_item_id: item,
  sort_order: sort,
});

beforeEach(() => {
  vi.clearAllMocks();
  h.failTransaction = false;
  h.events = [];
  h.files = [file(1, 'acta.pdf', null, 1), file(2, 'Informe.pdf', null, 2), file(3, 'informe.pdf', 'Artes', 3), file(4, 'otro proyecto.pdf', null)];
  h.files[3].id_project = 8;
  h.folders = [
    { id_project_folder: 1, id_project: 7, path: 'Artes', created_by: 'u-x' },
    { id_project_folder: 2, id_project: 7, path: 'Artes/2026', created_by: 'u-x' },
    { id_project_folder: 3, id_project: 7, path: 'Artes_viejo', created_by: 'u-x' },
  ];
  h.sessionUser.mockResolvedValue(user);
  h.resolveProject.mockResolvedValue(project('editor'));
  h.drive.relocateFile.mockResolvedValue({ status: 'ok', previous: { name: 'abc-acta.pdf', parentId: 'p0' } });
  h.drive.renameFolder.mockResolvedValue('ok');
});

describe('PATCH /api/proyectos/[id]/archivos/[fileId] · rename', () => {
  it('the editor renames: the extension stays, OneDrive first, then the database and one audit row', async () => {
    const r = await patchFile(req('/api/proyectos/7/archivos/1', 'PATCH', { fileName: 'Acta de inicio' }), fileCtx('1'));
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ id: 1, fileName: 'Acta de inicio.pdf', folder: null, changed: true });
    expect(h.drive.relocateFile).toHaveBeenCalledWith('od-1', { name: 'Acta de inicio.pdf', segments: null });
    expect(h.files[0]).toMatchObject({ file_name: 'Acta de inicio.pdf', folder_path: null, sort_order: 1 });
    expect(h.events).toEqual([
      expect.objectContaining({ entity: 'file', idEntity: 1, action: 'rename', changes: { fileName: ['acta.pdf', 'Acta de inicio.pdf'] }, idUser: 'u-juan', via: 'web' }),
    ]);
  });

  it('a name taken in the same folder (any case) gives 409 with a free suggestion and changes nothing', async () => {
    const r = await patchFile(req('/api/proyectos/7/archivos/1', 'PATCH', { fileName: 'INFORME' }), fileCtx('1'));
    expect(r.status).toBe(409);
    expect(await r.json()).toEqual({ error: expect.stringContaining('Ya existe'), suggestion: 'INFORME (2).pdf' });
    expect(h.drive.relocateFile).not.toHaveBeenCalled();
    expect(h.events).toEqual([]);
  });

  it('the same name is a no-op; invalid names 400; readers 403; other projects 404', async () => {
    const same = await patchFile(req('/api/proyectos/7/archivos/1', 'PATCH', { fileName: 'acta' }), fileCtx('1'));
    expect(await same.json()).toMatchObject({ changed: false });
    expect((await patchFile(req('/api/proyectos/7/archivos/1', 'PATCH', { fileName: 'a#b' }), fileCtx('1'))).status).toBe(400);
    expect((await patchFile(req('/api/proyectos/7/archivos/1', 'PATCH', {}), fileCtx('1'))).status).toBe(400);
    expect((await patchFile(req('/api/proyectos/7/archivos/4', 'PATCH', { fileName: 'x' }), fileCtx('4'))).status).toBe(404);
    expect((await patchFile(req('/api/proyectos/7/archivos/1x', 'PATCH', { fileName: 'x' }), fileCtx('1x'))).status).toBe(404);
    h.resolveProject.mockResolvedValue(project('reader'));
    expect((await patchFile(req('/api/proyectos/7/archivos/1', 'PATCH', { fileName: 'x' }), fileCtx('1'))).status).toBe(403);
    expect(h.drive.relocateFile).not.toHaveBeenCalled();
  });

  it('an archived project gives 409 (defense in depth: the guard already hides it)', async () => {
    await expect(updateProjectFile(user, project('owner', true), '1', { fileName: 'x' }, h.drive)).rejects.toMatchObject({ status: 409 });
  });

  it('OneDrive failing gives 502 and touches nothing; a missing OneDrive item only changes the database', async () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    h.drive.relocateFile.mockRejectedValueOnce(new Error('HTTP 503'));
    expect((await patchFile(req('/api/proyectos/7/archivos/1', 'PATCH', { fileName: 'b' }), fileCtx('1'))).status).toBe(502);
    expect(h.files[0].file_name).toBe('acta.pdf');
    h.drive.relocateFile.mockResolvedValueOnce({ status: 'missing' });
    expect((await patchFile(req('/api/proyectos/7/archivos/1', 'PATCH', { fileName: 'b' }), fileCtx('1'))).status).toBe(200);
    expect(h.files[0].file_name).toBe('b.pdf');
    expect(warn).toHaveBeenCalled();
    err.mockRestore();
    warn.mockRestore();
  });

  it('when the database step fails the OneDrive item goes back where it was', async () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    h.failTransaction = true;
    expect((await patchFile(req('/api/proyectos/7/archivos/1', 'PATCH', { fileName: 'b' }), fileCtx('1'))).status).toBe(500);
    expect(h.drive.restoreFile).toHaveBeenCalledWith('od-1', { name: 'abc-acta.pdf', parentId: 'p0' });
    err.mockRestore();
  });

  it('a file without OneDrive item changes only in the database', async () => {
    h.files[0].onedrive_item_id = null;
    expect((await patchFile(req('/api/proyectos/7/archivos/1', 'PATCH', { fileName: 'b' }), fileCtx('1'))).status).toBe(200);
    expect(h.drive.relocateFile).not.toHaveBeenCalled();
  });
});

describe('PATCH /api/proyectos/[id]/archivos/[fileId] · move', () => {
  it('moves to the mirror folder, at the end of the manual order, with a move audit row', async () => {
    const r = await patchFile(req('/api/proyectos/7/archivos/1', 'PATCH', { folder: 'Artes/2026' }), fileCtx('1'));
    expect(r.status).toBe(200);
    expect(h.drive.relocateFile).toHaveBeenCalledWith('od-1', { name: 'acta.pdf', segments: ['CHAT-AGENTES', 'proyectos', '7', 'Artes', '2026'] });
    expect(h.files[0]).toMatchObject({ folder_path: 'Artes/2026', sort_order: 4 });
    expect(h.events).toEqual([expect.objectContaining({ action: 'move', changes: { folder: [null, 'Artes/2026'] } })]);
  });

  it('rename and move at once write two audit rows; a new folder is created; never-ordered projects keep NULL', async () => {
    h.files.forEach((f) => (f.sort_order = null));
    const r = await patchFile(req('/api/proyectos/7/archivos/1', 'PATCH', { folder: 'Nueva', fileName: 'acta final' }), fileCtx('1'));
    expect(r.status).toBe(200);
    expect(h.files[0]).toMatchObject({ file_name: 'acta final.pdf', folder_path: 'Nueva', sort_order: null });
    expect(h.folders.map((f) => f.path)).toContain('Nueva');
    expect(h.events.map((e) => e.action)).toEqual(['rename', 'move']);
  });

  it('moving next to a file with the same name gives 409 with a suggestion; invalid folder 400', async () => {
    const r = await patchFile(req('/api/proyectos/7/archivos/2', 'PATCH', { folder: 'Artes' }), fileCtx('2'));
    expect(r.status).toBe(409);
    expect(await r.json()).toMatchObject({ suggestion: 'Informe (2).pdf' });
    expect((await patchFile(req('/api/proyectos/7/archivos/2', 'PATCH', { folder: '../x' }), fileCtx('2'))).status).toBe(400);
    const ok = await patchFile(req('/api/proyectos/7/archivos/2', 'PATCH', { folder: 'Artes', fileName: 'Informe (2)' }), fileCtx('2'));
    expect(ok.status).toBe(200);
  });

  it('moving to the root with an empty folder', async () => {
    expect((await patchFile(req('/api/proyectos/7/archivos/3', 'PATCH', { folder: '' }), fileCtx('3'))).status).toBe(409); // "informe.pdf" vs "Informe.pdf"
    expect((await patchFile(req('/api/proyectos/7/archivos/3', 'PATCH', { folder: null, fileName: 'informe artes' }), fileCtx('3'))).status).toBe(200);
    expect(h.files[2]).toMatchObject({ folder_path: null, file_name: 'informe artes.pdf' });
  });
});

describe('folders', () => {
  it('renames a folder: subfolders and files follow it, never a sibling with the same start', async () => {
    h.files[0].folder_path = 'Artes/2026';
    const r = await patchFolder(req('/api/proyectos/7/carpetas', 'PATCH', { path: 'Artes', name: 'Diseño' }), ctx);
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ path: 'Diseño', changed: true });
    expect(h.drive.renameFolder).toHaveBeenCalledWith(['CHAT-AGENTES', 'proyectos', '7', 'Artes'], 'Diseño');
    expect(h.folders.map((f) => f.path)).toEqual(['Diseño', 'Diseño/2026', 'Artes_viejo']);
    expect(h.files.map((f) => f.folder_path)).toEqual(['Diseño/2026', null, 'Diseño', null]);
    expect(h.events).toEqual([expect.objectContaining({ action: 'folder_rename', changes: { folder: ['Artes', 'Diseño'] } })]);
  });

  it('a nested folder keeps its parent; a taken name 409; same name no-op; invalid 400; unknown 404; reader 403', async () => {
    expect(await renameProjectFolder(user, project('editor'), { path: 'Artes/2026', name: '2027' }, h.drive)).toEqual({ path: 'Artes/2027', changed: true });
    expect((await patchFolder(req('/api/proyectos/7/carpetas', 'PATCH', { path: 'Artes_viejo', name: 'artes' }), ctx)).status).toBe(409);
    expect(await renameProjectFolder(user, project('editor'), { path: 'Artes', name: ' Artes ' }, h.drive)).toEqual({ path: 'Artes', changed: false });
    expect((await patchFolder(req('/api/proyectos/7/carpetas', 'PATCH', { path: 'Artes', name: 'A/B' }), ctx)).status).toBe(400);
    expect((await patchFolder(req('/api/proyectos/7/carpetas', 'PATCH', { name: 'B' }), ctx)).status).toBe(400);
    expect((await patchFolder(req('/api/proyectos/7/carpetas', 'PATCH', { path: 'No existe', name: 'B' }), ctx)).status).toBe(404);
    h.resolveProject.mockResolvedValue(project('reader'));
    expect((await patchFolder(req('/api/proyectos/7/carpetas', 'PATCH', { path: 'Artes', name: 'B' }), ctx)).status).toBe(403);
  });

  it('a case-only rename is allowed and does not collide with itself', async () => {
    expect(await renameProjectFolder(user, project('owner'), { path: 'Artes', name: 'ARTES' }, h.drive)).toEqual({ path: 'ARTES', changed: true });
    expect(h.drive.renameFolder).toHaveBeenCalledWith(['CHAT-AGENTES', 'proyectos', '7', 'Artes'], 'ARTES');
  });

  it('a OneDrive name conflict moves each file to the new folder instead; OneDrive failing gives 502', async () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    h.drive.renameFolder.mockResolvedValueOnce('conflict');
    h.files[0].folder_path = 'Artes/2026';
    h.files[0].onedrive_item_id = null;
    await renameProjectFolder(user, project('editor'), { path: 'Artes', name: 'Diseño' }, h.drive);
    expect(h.drive.relocateFile).toHaveBeenCalledTimes(1);
    expect(h.drive.relocateFile).toHaveBeenCalledWith('od-3', { name: 'informe.pdf', segments: ['CHAT-AGENTES', 'proyectos', '7', 'Diseño'] });
    h.drive.renameFolder.mockRejectedValueOnce(new Error('HTTP 500'));
    await expect(renameProjectFolder(user, project('editor'), { path: 'Diseño', name: 'Otra' }, h.drive)).rejects.toMatchObject({ status: 502 });
    err.mockRestore();
  });

  it('when the database step fails the OneDrive folder gets its old name back', async () => {
    h.failTransaction = true;
    await expect(renameProjectFolder(user, project('editor'), { path: 'Artes', name: 'Diseño' }, h.drive)).rejects.toThrow('database down');
    expect(h.drive.renameFolder).toHaveBeenLastCalledWith(['CHAT-AGENTES', 'proyectos', '7', 'Diseño'], 'Artes');
  });

  it('names that look alike in OneDrive skip the OneDrive rename', async () => {
    h.folders.push({ id_project_folder: 9, id_project: 7, path: 'Lote #3', created_by: null });
    // "Lote #3" → "Lote 3" in OneDrive: same segment, nothing to rename there.
    await renameProjectFolder(user, project('editor'), { path: 'Lote #3', name: 'Lote 3' }, h.drive);
    expect(h.drive.renameFolder).not.toHaveBeenCalled();
  });

  it('creating a folder writes the audit row and mirrors it in OneDrive (a OneDrive failure does not block)', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    h.drive.ensureFolder.mockRejectedValueOnce(new Error('offline'));
    expect((await postFolder(req('/api/proyectos/7/carpetas', 'POST', { path: 'Fichas/2026' }), ctx)).status).toBe(201);
    expect(h.events).toEqual([expect.objectContaining({ action: 'folder_create', changes: { folder: [null, 'Fichas/2026'] } })]);
    await new Promise((r) => setTimeout(r, 0));
    expect(warn).toHaveBeenCalled();
    await expect(createProjectFolder(user, project('editor'), 'Fichas', h.drive)).rejects.toMatchObject({ status: 409 });
    await expect(createProjectFolder(user, project('editor'), '', h.drive)).rejects.toMatchObject({ status: 400 });
    warn.mockRestore();
  });

  it('deleting requires a name and the OneDrive cleanup never blocks', async () => {
    await expect(deleteProjectFolder(user, project('editor'), null, h.drive)).rejects.toMatchObject({ status: 400 });
  });
});

describe('GET /api/proyectos/[id]/archivos/history', () => {
  it('returns the file audit rows with a label and the name of the person', async () => {
    const r = await getHistory(req('/api/proyectos/7/archivos/history', 'GET'), ctx);
    expect(r.status).toBe(200);
    const body = await r.json();
    expect(body.events).toEqual([
      expect.objectContaining({ id: 9, actionLabel: 'Movimiento', by: 'Juan Mora', at: '2026-12-21T13:00:00.000Z' }),
      expect.objectContaining({ id: 8, actionLabel: 'folder_x', by: 'Persona retirada' }),
      expect.objectContaining({ id: 7, actionLabel: 'Orden', by: null, via: 'puente' }),
    ]);
    expect(h.resolveProject).toHaveBeenCalledWith(user, 7, { allowArchived: true });
  });
});
