import { beforeEach, describe, expect, it, vi } from 'vitest';

/*
 * FILE ORGANIZATION PROPOSALS (2026-12-22): shape rules, plan against the current files, and the run after
 * a person confirms (createProjectFolder / updateProjectFile are mocked: they have their own tests).
 */
const h = vi.hoisted(() => ({
  files: [] as { id_project_file: number; file_name: string; folder_path: string | null }[],
  folders: [] as { path: string }[],
  createFolder: vi.fn(),
  updateFile: vi.fn(),
}));
vi.mock('../../prisma', () => ({ prisma: { chatProjectFile: { findMany: vi.fn(async () => h.files) }, chatProjectFolder: { findMany: vi.fn(async () => h.folders) } } }));
vi.mock('../acciones', () => ({
  ProyectoError: class extends Error { // english-check-ignore: legacy export name
    constructor(message: string, public status = 400) {
      super(message);
    }
  },
}));
vi.mock('../file-manage-db', () => ({ createProjectFolder: h.createFolder, updateProjectFile: h.updateFile }));
vi.mock('../project-drive', () => ({ graphProjectDrive: {} }));

import type { ProjectAccess } from '../../chat/projects';
import { ProyectoError } from '../acciones';
import { organizeProjectFiles } from '../file-organize';
import { filesOrganizeSummary, matchExistingFolder, MAX_PROPOSED_MOVES, planFileOrganization, validateFilesOrganize, type FilesOrganizePayload } from '../file-proposal-rules';
import { PUENTE_KINDS, puedeConfirmar, validarPropuesta } from '../propuestas-rules';

const payload = (moves: FilesOrganizePayload['moves'], folders: string[] = []): FilesOrganizePayload => ({ kind: 'files_organize', folders, moves });
const files = [
  { id: 1, fileName: 'model.pdf', folder: null },
  { id: 2, fileName: 'Notes.md', folder: null },
  { id: 3, fileName: 'notes.md', folder: 'Docs' },
];

describe('shape rules', () => {
  it('normalizes folders, removes repeated ones and keeps null as the root', () => {
    const r = validateFilesOrganize({ folders: [' 01  Docs/ ', '01 docs'], moves: [{ idFile: 1, folder: '02 Tech / Old' }, { idFile: 2, folder: null }] });
    expect(r).toEqual({ ok: true, value: payload([{ idFile: 1, folder: '02 Tech/Old' }, { idFile: 2, folder: null }], ['01 Docs']) });
  });

  it('rejects escapes, missing targets, repeated files, bad ids, empty proposals and too many moves', () => {
    const bad = (raw: Record<string, unknown>) => expect(validateFilesOrganize(raw).ok).toBe(false);
    bad({ moves: [{ idFile: 1, folder: '../x' }] });
    bad({ moves: [{ idFile: 1 }] });
    bad({ moves: [{ idFile: 1, folder: 5 }] });
    bad({ moves: [{ idFile: 1, folder: 'A' }, { idFile: 1, folder: 'B' }] });
    bad({ moves: [{ idFile: '1', folder: 'A' }] });
    bad({ moves: [null] });
    bad({ folders: [''] });
    bad({ folders: 'A' });
    bad({});
    bad({ moves: Array.from({ length: MAX_PROPOSED_MOVES + 1 }, (_, i) => ({ idFile: i + 1, folder: 'A' })) });
  });

  it('the bridge may propose it and only a role that contributes may confirm it', () => {
    expect(validarPropuesta({ kind: 'files_organize', folders: ['A'] }, PUENTE_KINDS).ok).toBe(true);
    const p = { source: 'puente' as const, requestedFor: null, kind: 'files_organize' as const };
    expect(puedeConfirmar(p, { id: 'u', caps: { contribute: true, manageMembers: false } }).ok).toBe(true);
    expect(puedeConfirmar(p, { id: 'u', caps: { contribute: false, manageMembers: false } }).ok).toBe(false);
  });

  it('the summary says how many files move, where, and which folders stay empty', () => {
    expect(filesOrganizeSummary(payload([{ idFile: 1, folder: 'Docs/Old' }, { idFile: 2, folder: null }], ['Docs', 'Inputs']))).toBe(
      'Organizar los archivos: mover 2 archivos a Docs/Old, la raíz; crear la carpeta Inputs'
    );
  });
});

describe('plan against the current files', () => {
  it('reuses the spelling of existing folders and skips files already in place', () => {
    expect(matchExistingFolder('docs/New', ['Docs'])).toBe('Docs/New');
    const plan = planFileOrganization(payload([{ idFile: 1, folder: 'docs' }, { idFile: 3, folder: 'DOCS' }]), files, ['Docs']);
    expect(plan).toEqual({ newFolders: [], moves: [{ idFile: 1, fileName: 'model.pdf', from: null, to: 'Docs' }], missing: [], collisions: [] });
  });

  it('a new folder used twice, with another case, is created once', () => {
    const plan = planFileOrganization(payload([{ idFile: 1, folder: 'New/A' }, { idFile: 2, folder: 'new/a' }], ['New']), files, []);
    expect(plan.newFolders).toEqual(['New', 'New/A']);
    expect(plan.moves.map((m) => m.to)).toEqual(['New/A', 'New/A']);
  });

  it('reports files that are gone and repeated names (any case), there now or arriving together', () => {
    const plan = planFileOrganization(payload([{ idFile: 2, folder: 'Docs' }, { idFile: 99, folder: 'Docs' }]), files, ['Docs']);
    expect(plan.missing).toEqual([99]);
    expect(plan.collisions).toEqual([{ fileName: 'Notes.md', folder: 'Docs' }]);
    expect(planFileOrganization(payload([{ idFile: 2, folder: 'X' }, { idFile: 3, folder: 'X' }]), files, ['Docs']).collisions).toHaveLength(2);
  });
});

describe('run after the confirmation', () => {
  const user = { id: 'u-1', email: 'a@x.co' };
  const project: ProjectAccess = { idProject: 7, name: 'P', idCompany: 1, profile: 'gss', role: 'editor', archived: false };
  const origin = { via: 'puente' as const, idAgent: 21, note: 'proposal #5' };
  beforeEach(() => {
    vi.clearAllMocks();
    h.createFolder.mockReset();
    h.updateFile.mockReset();
    h.files = files.map((f) => ({ id_project_file: f.id, file_name: f.fileName, folder_path: f.folder }));
    h.folders = [{ path: 'Docs' }];
  });

  it('creates the folders first and moves each file as the person who confirms, keeping the agent in the audit', async () => {
    const r = await organizeProjectFiles(user, project, payload([{ idFile: 1, folder: 'Tech' }, { idFile: 99, folder: 'Tech' }]), origin);
    expect(h.createFolder).toHaveBeenCalledWith(user, project, 'Tech', {}, origin);
    expect(h.updateFile).toHaveBeenCalledTimes(1);
    expect(h.updateFile).toHaveBeenCalledWith(user, project, '1', { folder: 'Tech' }, {}, origin);
    expect(h.createFolder.mock.invocationCallOrder[0]).toBeLessThan(h.updateFile.mock.invocationCallOrder[0]);
    expect(r).toBe('1 carpeta creada, 1 archivo movido, 1 archivo ya no está en el proyecto.');
  });

  it('a repeated name stops everything before the first change', async () => {
    await expect(organizeProjectFiles(user, project, payload([{ idFile: 1, folder: 'Tech' }, { idFile: 2, folder: 'Docs' }]), origin)).rejects.toMatchObject({ status: 409 });
    expect(h.createFolder).not.toHaveBeenCalled();
    expect(h.updateFile).not.toHaveBeenCalled();
  });

  it('when OneDrive fails halfway it says how many moved, and confirming again only does the rest', async () => {
    const p = payload([{ idFile: 1, folder: 'Tech' }, { idFile: 2, folder: 'Tech' }]);
    h.updateFile.mockResolvedValueOnce({}).mockRejectedValueOnce(new ProyectoError('OneDrive falló.', 502));
    await expect(organizeProjectFiles(user, project, p, origin)).rejects.toMatchObject({ status: 502, message: expect.stringContaining('Se movieron 1 de 2 archivos') });
    h.files[0].folder_path = 'Tech';
    h.folders.push({ path: 'Tech' });
    h.updateFile.mockReset();
    expect(await organizeProjectFiles(user, project, p, origin)).toBe('1 archivo movido.');
    expect(h.updateFile.mock.calls.map((c) => c[2])).toEqual(['2']);
  });

  it('nothing left to do is not an error', async () => {
    expect(await organizeProjectFiles(user, project, payload([{ idFile: 3, folder: 'Docs' }]), origin)).toMatch(/no hubo cambios/);
  });
});
