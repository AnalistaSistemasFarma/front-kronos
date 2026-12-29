import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

/**
 * File organization proposals (2026-12-22) against a real SQL Server: the agent proposes, nothing changes,
 * a reader cannot confirm, the editor confirms once, and the audit keeps the person and the agent.
 * OneDrive is a fake.
 */
const url = process.env.SGC_IT_DATABASE_URL;

vi.mock('../../../lib/prisma', async () => {
  const { PrismaClient } = await import('../../../app/generated/prisma');
  return { prisma: new PrismaClient({ datasources: { db: { url: process.env.SGC_IT_DATABASE_URL ?? 'sqlserver://localhost:1;database=x;user=x;password=x' } } }) };
});
vi.mock('../../../lib/mssqlPool', () => ({ sql: {}, withMssqlPool: async () => { throw new Error('no mssql in this test'); } }));
vi.mock('../../../components/microsoft-365/useGetMicrosoftToken', () => ({ useGetMicrosoftToken: async () => null }));
vi.mock('../../../lib/proyectos/project-drive', () => ({
  DriveError: class extends Error {},
  graphProjectDrive: {
    relocateFile: async () => ({ status: 'ok', previous: { name: 'x', parentId: null } }),
    restoreFile: async () => undefined,
    renameFolder: async () => 'ok',
    ensureFolder: async () => undefined,
    deleteFolderIfEmpty: async () => undefined,
  },
}));

import { prisma } from '../../../lib/prisma';
import { confirmarPropuesta, crearPropuestasDelPuente, pendingFileProposals, propuestasPendientes, rechazarPropuesta } from '../../../lib/proyectos/propuestas';
import type { ProjectAccess, ProjectUser } from '../../../lib/chat/projects';

describe.skipIf(!url)('Projects · file organization proposals · SQL Server integration', () => {
  const s = Date.now().toString(36);
  let editor: ProjectUser;
  let idAgent = 0;
  let idProject = 0;
  let idConversation = 0;
  let foreignFile = 0;
  const ids: number[] = [];
  const access = (role: ProjectAccess['role']): ProjectAccess => ({ idProject, name: 'Files IT', idCompany: 0, profile: 'sin-conectores', role, archived: false });
  const propose = (items: unknown) => crearPropuestasDelPuente({ id: idConversation, idProject }, idAgent, items);
  const folderOf = async (id: number) => (await prisma.chatProjectFile.findUniqueOrThrow({ where: { id_project_file: id } })).folder_path;

  beforeAll(async () => {
    const company = await prisma.company.create({ data: { company: `FILES-IT-${s}` } });
    const person = await prisma.user.create({ data: { email: `files.${s}@gsslatam.com`, name: 'Editor IT', isActive: true } });
    editor = { id: person.id, email: person.email };
    const agent = await prisma.agent.create({ data: { code: `files-it-${s}`, display_name: 'Orus IT' } });
    idAgent = agent.id_agent;
    const mk = async (name: string) =>
      (await prisma.chatProject.create({ data: { name, id_agent: idAgent, id_company: company.id_company, profile: 'sin-conectores', created_by: editor.id } })).id_project;
    idProject = await mk('Files IT');
    const other = await mk('Other files IT');
    const conversation = await prisma.chatConversation.create({ data: { id_agent: idAgent, id_user: editor.id, kind: 'project', id_project: idProject } });
    idConversation = conversation.id;
    for (const file_name of ['model.pdf', 'notes.md']) ids.push((await prisma.chatProjectFile.create({ data: { id_project: idProject, file_name } })).id_project_file);
    foreignFile = (await prisma.chatProjectFile.create({ data: { id_project: other, file_name: 'other.pdf' } })).id_project_file;
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it('proposing changes nothing, a file of another project is rejected, and the card lists every move', async () => {
    const r = await propose([
      { kind: 'files_organize', folders: ['Inputs'], moves: [{ idFile: ids[0], folder: 'Tech/Current' }, { idFile: ids[1], folder: 'Context' }] },
      { kind: 'files_organize', moves: [{ idFile: foreignFile, folder: 'Tech' }] },
    ]);
    expect(r.creadas).toHaveLength(1);
    expect(r.rechazadas).toEqual([{ indice: 1, error: expect.stringContaining('no es de este proyecto') }]);
    expect(await folderOf(ids[0])).toBeNull();
    const [card] = await pendingFileProposals(editor, access('editor'));
    expect(card).toMatchObject({
      id: r.creadas[0],
      puedoConfirmar: true, // english-check-ignore: legacy API field
      problem: null,
      newFolders: ['Inputs', 'Tech/Current', 'Context'],
      moves: [{ fileName: 'model.pdf', from: null, to: 'Tech/Current' }, { fileName: 'notes.md', from: null, to: 'Context' }],
    });
    // It waits in the Files tab, not in the schedule.
    expect(await propuestasPendientes(editor, access('editor'))).toEqual([]);
  });

  it('a reader cannot confirm; the editor confirms once and the audit keeps the person and the agent', async () => {
    const [card] = await pendingFileProposals(editor, access('reader'));
    expect(card.puedoConfirmar).toBe(false);
    await expect(confirmarPropuesta(editor, access('reader'), card.id)).rejects.toMatchObject({ status: 403 });
    expect(await folderOf(ids[0])).toBeNull();

    expect(await confirmarPropuesta(editor, access('editor'), card.id)).toEqual({ resultado: '3 carpetas creadas, 2 archivos movidos.' });
    expect(await folderOf(ids[0])).toBe('Tech/Current');
    expect(await folderOf(ids[1])).toBe('Context');
    const folders = await prisma.chatProjectFolder.findMany({ where: { id_project: idProject }, orderBy: { path: 'asc' } });
    expect(folders.map((f) => f.path)).toEqual(['Context', 'Inputs', 'Tech', 'Tech/Current']);
    const events = await prisma.chatProjectEvent.findMany({ where: { id_project: idProject, entity: 'file', action: 'move' } });
    expect(events).toHaveLength(2);
    expect(events[0]).toMatchObject({ id_user: editor.id, id_agent: idAgent, via: 'puente' });
    expect(events[0].detail).toContain(`#${card.id}`);
    await expect(confirmarPropuesta(editor, access('editor'), card.id)).rejects.toMatchObject({ status: 409 });
    expect(await pendingFileProposals(editor, access('editor'))).toEqual([]);
  });

  it('rejecting leaves the files where they were', async () => {
    const r = await propose([{ kind: 'files_organize', moves: [{ idFile: ids[0], folder: null }] }]);
    await rechazarPropuesta(editor, access('editor'), r.creadas[0]);
    expect(await folderOf(ids[0])).toBe('Tech/Current');
  });
});
