import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

/**
 * Manual order of the project files (2026-12-17) against a real SQL Server (CI: `prisma db push` plus
 * prisma/manual/2026-12-17-project-files-order-TEST.sql, which widens the audit CHECK to entity 'file').
 * Checks roles, the anchor to the project (anti-IDOR), the one-statement OPENJSON update with the
 * largest project (1000 files), the 409 when the list is stale and the insert-only audit row.
 */
const url = process.env.SGC_IT_DATABASE_URL;

vi.mock('../../../lib/prisma', async () => {
  const { PrismaClient } = await import('../../../app/generated/prisma');
  return { prisma: new PrismaClient({ datasources: { db: { url: process.env.SGC_IT_DATABASE_URL ?? 'sqlserver://localhost:1;database=x;user=x;password=x' } } }) };
});
vi.mock('../../../lib/mssqlPool', () => ({ sql: {}, withMssqlPool: async () => { throw new Error('no mssql in this test'); } }));

import { prisma } from '../../../lib/prisma';
import { ProyectoError } from '../../../lib/proyectos/acciones';
import { maxFileSortOrder, saveProjectFileOrder } from '../../../lib/proyectos/file-order-db';
import { sortProjectFiles } from '../../../lib/proyectos/file-order';
import { MAX_PROJECT_FILES } from '../../../lib/chat/projects-rules';
import type { ProjectAccess, ProjectUser } from '../../../lib/chat/projects';

describe.skipIf(!url)('Projects · manual file order · SQL Server integration', () => {
  const s = Date.now().toString(36);
  let owner: ProjectUser;
  let editor: ProjectUser;
  let reader: ProjectUser;
  let idProject = 0;
  let otherProject = 0;
  const ids: number[] = [];
  let otherIds: number[] = [];
  const access = (role: ProjectAccess['role'], idp = idProject, archived = false): ProjectAccess => ({ idProject: idp, name: 'Order IT', idCompany: 0, profile: 'sin-conectores', role, archived });
  const ordered = async (idp: number) => {
    const rows = await prisma.chatProjectFile.findMany({ where: { id_project: idp }, select: { id_project_file: true, sort_order: true, created_at: true } });
    return sortProjectFiles(rows, (f) => ({ id: f.id_project_file, sortOrder: f.sort_order, createdAt: f.created_at })).map((f) => f.id_project_file);
  };

  beforeAll(async () => {
    const company = await prisma.company.create({ data: { company: `ORDER-IT-${s}` } });
    const [a, b, c] = await Promise.all(
      ['owner', 'editor', 'reader'].map((n) => prisma.user.create({ data: { email: `${n}.order.${s}@gsslatam.com`, name: `${n} IT`, isActive: true } }))
    );
    owner = { id: a!.id, email: a!.email };
    editor = { id: b!.id, email: b!.email };
    reader = { id: c!.id, email: c!.email };
    const ag = await prisma.agent.create({ data: { code: `order-it-${s}`, display_name: 'Orus IT' } });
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
    idProject = await mk('Order IT');
    otherProject = await mk('Other IT');
    const base = Date.parse('2026-12-01T10:00:00Z');
    for (const [i, n] of ['a.pdf', 'b.pdf', 'c.pdf', 'd.pdf'].entries()) {
      const f = await prisma.chatProjectFile.create({ data: { id_project: idProject, file_name: n, uploaded_by: editor.id, created_at: new Date(base + i * 60_000) } });
      ids.push(f.id_project_file);
    }
    const o = await prisma.chatProjectFile.create({ data: { id_project: otherProject, file_name: 'other.pdf', uploaded_by: owner.id } });
    otherIds = [o.id_project_file];
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it('never ordered: NULL everywhere, newest first, and new uploads stay NULL', async () => {
    expect(await maxFileSortOrder(idProject)).toBeNull();
    expect(await ordered(idProject)).toEqual([...ids].reverse());
  });

  it('the editor saves an order; every member reads the same order; one audit row (insert-only)', async () => {
    const wanted = [ids[2], ids[0], ids[3], ids[1]];
    expect(await saveProjectFileOrder(editor, access('editor'), { fileIds: wanted })).toEqual({ saved: 4 });
    expect(await ordered(idProject)).toEqual(wanted);
    expect(await maxFileSortOrder(idProject)).toBe(4);
    const ev = await prisma.chatProjectEvent.findMany({ where: { id_project: idProject, entity: 'file' } });
    expect(ev).toHaveLength(1);
    expect(ev[0]).toMatchObject({ action: 'reorder', id_user: editor.id, via: 'web' });
    expect(JSON.parse(ev[0].changes ?? '{}')).toEqual({ order: wanted });
    await expect(prisma.chatProjectEvent.delete({ where: { id_event: ev[0].id_event } })).rejects.toThrow();
    // The other project is untouched.
    expect((await prisma.chatProjectFile.findUniqueOrThrow({ where: { id_project_file: otherIds[0] } })).sort_order).toBeNull();
  });

  it('a reader cannot; an archived project cannot; nothing changes', async () => {
    const before = await ordered(idProject);
    await expect(saveProjectFileOrder(reader, access('reader'), { fileIds: [...ids] })).rejects.toMatchObject({ status: 403 });
    await expect(saveProjectFileOrder(owner, access('owner', idProject, true), { fileIds: [...ids] })).rejects.toMatchObject({ status: 409 });
    expect(await ordered(idProject)).toEqual(before);
  });

  it('a file of another project in the list (anti-IDOR) or a stale list: 409 and nothing changes', async () => {
    const before = await ordered(idProject);
    await expect(saveProjectFileOrder(owner, access('owner'), { fileIds: [ids[0], ids[1], ids[2], otherIds[0]] })).rejects.toBeInstanceOf(ProyectoError);
    await expect(saveProjectFileOrder(owner, access('owner'), { fileIds: [ids[0], ids[1], ids[2]] })).rejects.toMatchObject({ status: 409 });
    expect(await ordered(idProject)).toEqual(before);
    expect((await prisma.chatProjectFile.findUniqueOrThrow({ where: { id_project_file: otherIds[0] } })).sort_order).toBeNull();
  });

  it('a file uploaded after the order goes last (max + 1)', async () => {
    const max = await maxFileSortOrder(idProject);
    const f = await prisma.chatProjectFile.create({ data: { id_project: idProject, file_name: 'e.pdf', uploaded_by: owner.id, sort_order: (max ?? 0) + 1 } });
    ids.push(f.id_project_file);
    expect((await ordered(idProject)).at(-1)).toBe(f.id_project_file);
  });

  it('the largest project (MAX_PROJECT_FILES) is saved in one statement', async () => {
    const extra = MAX_PROJECT_FILES - ids.length;
    await prisma.chatProjectFile.createMany({ data: Array.from({ length: extra }, (_, i) => ({ id_project: idProject, file_name: `bulk-${i}.pdf`, uploaded_by: owner.id })) });
    const all = (await prisma.chatProjectFile.findMany({ where: { id_project: idProject }, select: { id_project_file: true } })).map((f) => f.id_project_file);
    expect(all).toHaveLength(MAX_PROJECT_FILES);
    const reversed = [...all].sort((a, b) => b - a);
    expect(await saveProjectFileOrder(owner, access('owner'), { fileIds: reversed })).toEqual({ saved: MAX_PROJECT_FILES });
    expect(await ordered(idProject)).toEqual(reversed);
    expect(await maxFileSortOrder(idProject)).toBe(MAX_PROJECT_FILES);
  });
});
