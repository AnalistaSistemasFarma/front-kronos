import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

/**
 * Rename and move of the project files and folders (2026-12-21) against a real SQL Server (CI: `prisma db
 * push` plus the 2026-12-17 TEST script, whose CHECK already accepts entity 'file'). OneDrive is a fake that
 * records the calls. Checks the anchor to the project, the case-insensitive duplicate rule, the folder rename
 * with its subfolders and files (and not a sibling such as "A_B"), the sort order, and the audit rows.
 */
const url = process.env.SGC_IT_DATABASE_URL;

vi.mock('../../../lib/prisma', async () => {
  const { PrismaClient } = await import('../../../app/generated/prisma');
  return { prisma: new PrismaClient({ datasources: { db: { url: process.env.SGC_IT_DATABASE_URL ?? 'sqlserver://localhost:1;database=x;user=x;password=x' } } }) };
});
vi.mock('../../../lib/mssqlPool', () => ({ sql: {}, withMssqlPool: async () => { throw new Error('no mssql in this test'); } }));
vi.mock('../../../components/microsoft-365/useGetMicrosoftToken', () => ({ useGetMicrosoftToken: async () => null }));

import { prisma } from '../../../lib/prisma';
import { createProjectFolder, deleteProjectFolder, projectFileHistory, renameProjectFolder, updateProjectFile } from '../../../lib/proyectos/file-manage-db';
import type { ProjectDrive } from '../../../lib/proyectos/project-drive';
import type { ProjectAccess, ProjectUser } from '../../../lib/chat/projects';

describe.skipIf(!url)('Projects · rename and move files and folders · SQL Server integration', () => {
  const s = Date.now().toString(36);
  let owner: ProjectUser;
  let editor: ProjectUser;
  let reader: ProjectUser;
  let idProject = 0;
  let otherProject = 0;
  const ids: Record<string, number> = {};
  const driveCalls: unknown[] = [];
  const drive: ProjectDrive = {
    relocateFile: async (itemId, target) => {
      driveCalls.push(['relocate', itemId, target]);
      return { status: 'ok', previous: { name: 'x', parentId: null } };
    },
    restoreFile: async () => undefined,
    renameFolder: async (segments, name) => {
      driveCalls.push(['renameFolder', segments, name]);
      return 'ok';
    },
    ensureFolder: async () => undefined,
    deleteFolderIfEmpty: async () => undefined,
  };
  const access = (role: ProjectAccess['role'], idp = idProject, archived = false): ProjectAccess => ({ idProject: idp, name: 'Rename IT', idCompany: 0, profile: 'sin-conectores', role, archived });
  const row = (id: number) => prisma.chatProjectFile.findUniqueOrThrow({ where: { id_project_file: id } });

  beforeAll(async () => {
    const company = await prisma.company.create({ data: { company: `RENAME-IT-${s}` } });
    const [a, b, c] = await Promise.all(
      ['owner', 'editor', 'reader'].map((n) => prisma.user.create({ data: { email: `${n}.rename.${s}@gsslatam.com`, name: `${n} IT`, isActive: true } }))
    );
    owner = { id: a!.id, email: a!.email };
    editor = { id: b!.id, email: b!.email };
    reader = { id: c!.id, email: c!.email };
    const ag = await prisma.agent.create({ data: { code: `rename-it-${s}`, display_name: 'Orus IT' } });
    const mk = async (name: string) => {
      const p = await prisma.chatProject.create({ data: { name, id_agent: ag.id_agent, id_company: company.id_company, profile: 'sin-conectores', created_by: owner.id } });
      await prisma.chatProjectMember.createMany({
        data: [
          { id_project: p.id_project, id_user: owner.id, role: 'owner' },
          { id_project: p.id_project, id_user: editor.id, role: 'editor' },
          { id_project: p.id_project, id_user: reader.id, role: 'reader' },
        ],
      });
      return p.id_project;
    };
    idProject = await mk('Rename IT');
    otherProject = await mk('Other rename IT');
    await prisma.chatProjectFolder.createMany({
      data: ['A', 'A/2026', 'A_B'].map((path) => ({ id_project: idProject, path, created_by: owner.id })),
    });
    const files: [string, string, string | null, number | null][] = [
      ['root', 'acta.pdf', null, 1],
      ['rootUpper', 'Informe.pdf', null, 2],
      ['inA', 'informe.pdf', 'A', 3],
      ['inA2026', 'plano.dwg', 'A/2026', 4],
      ['inAB', 'nota.txt', 'A_B', 5],
    ];
    for (const [key, file_name, folder_path, sort_order] of files) {
      const f = await prisma.chatProjectFile.create({ data: { id_project: idProject, file_name, folder_path, sort_order, onedrive_item_id: `it-${key}`, uploaded_by: owner.id } });
      ids[key] = f.id_project_file;
    }
    ids.other = (await prisma.chatProjectFile.create({ data: { id_project: otherProject, file_name: 'other.pdf', uploaded_by: owner.id } })).id_project_file;
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it('the editor renames a file: extension kept, one audit row that cannot be deleted', async () => {
    const r = await updateProjectFile(editor, access('editor'), String(ids.root), { fileName: 'Acta de inicio.docx' }, drive);
    expect(r).toMatchObject({ fileName: 'Acta de inicio.docx.pdf', changed: true });
    expect((await row(ids.root)).file_name).toBe('Acta de inicio.docx.pdf');
    const ev = await prisma.chatProjectEvent.findMany({ where: { id_project: idProject, entity: 'file', action: 'rename' } });
    expect(ev).toHaveLength(1);
    expect(ev[0]).toMatchObject({ id_entity: ids.root, id_user: editor.id, via: 'web' });
    expect(JSON.parse(ev[0].changes ?? '{}')).toEqual({ fileName: ['acta.pdf', 'Acta de inicio.docx.pdf'] });
    await expect(prisma.chatProjectEvent.delete({ where: { id_event: ev[0].id_event } })).rejects.toThrow();
  });

  it('duplicates are case-insensitive per folder; a reader, an archived project and another project are refused', async () => {
    await expect(updateProjectFile(owner, access('owner'), String(ids.rootUpper), { folder: 'A' }, drive)).rejects.toMatchObject({ status: 409, suggestion: 'Informe (2).pdf' });
    await expect(updateProjectFile(reader, access('reader'), String(ids.rootUpper), { fileName: 'x' }, drive)).rejects.toMatchObject({ status: 403 });
    await expect(updateProjectFile(owner, access('owner', idProject, true), String(ids.rootUpper), { fileName: 'x' }, drive)).rejects.toMatchObject({ status: 409 });
    await expect(updateProjectFile(owner, access('owner'), String(ids.other), { fileName: 'x' }, drive)).rejects.toMatchObject({ status: 404 });
    expect((await row(ids.rootUpper)).folder_path).toBeNull();
    expect((await row(ids.other)).file_name).toBe('other.pdf');
  });

  it('moving a file sends it to the end of the order and to the mirror folder', async () => {
    await updateProjectFile(editor, access('editor'), String(ids.rootUpper), { folder: 'A/2026' }, drive);
    expect(await row(ids.rootUpper)).toMatchObject({ folder_path: 'A/2026', sort_order: 6 });
    expect(driveCalls.at(-1)).toEqual(['relocate', 'it-rootUpper', { name: 'Informe.pdf', segments: ['CHAT-AGENTES', 'proyectos', String(idProject), 'A', '2026'] }]);
  });

  it('renaming a folder carries its subfolders and files, never the sibling "A_B"', async () => {
    expect(await renameProjectFolder(editor, access('editor'), { path: 'A', name: 'Diseño' }, drive)).toEqual({ path: 'Diseño', changed: true });
    const folders = (await prisma.chatProjectFolder.findMany({ where: { id_project: idProject }, orderBy: { path: 'asc' } })).map((f) => f.path);
    expect(folders.sort()).toEqual(['A_B', 'Diseño', 'Diseño/2026'].sort());
    expect((await row(ids.inA)).folder_path).toBe('Diseño');
    expect((await row(ids.inA2026)).folder_path).toBe('Diseño/2026');
    expect((await row(ids.rootUpper)).folder_path).toBe('Diseño/2026');
    expect((await row(ids.inAB)).folder_path).toBe('A_B');
    await expect(renameProjectFolder(editor, access('editor'), { path: 'A_B', name: 'diseño' }, drive)).rejects.toMatchObject({ status: 409 });
  });

  it('create and delete folders with audit rows; a folder with files cannot be deleted', async () => {
    await createProjectFolder(editor, access('editor'), 'Vacía/Sub', drive);
    await expect(deleteProjectFolder(editor, access('editor'), 'Diseño', drive)).rejects.toMatchObject({ status: 409 });
    expect(await deleteProjectFolder(editor, access('editor'), 'Vacía', drive)).toEqual({ removed: true });
    expect(await prisma.chatProjectFolder.count({ where: { id_project: idProject, path: { startsWith: 'Vac' } } })).toBe(0);
    const history = await projectFileHistory(access('reader'));
    expect(history.map((e) => e.action)).toEqual(['folder_delete', 'folder_create', 'folder_rename', 'move', 'rename']);
    expect(history[0].by).toBe('editor IT');
  });
});
