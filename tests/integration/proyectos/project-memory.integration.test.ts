import { readFileSync } from 'node:fs';
import sql from 'mssql';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

/** Memory of a project against a real SQL Server, with the same scripts that create and remove its tables in every environment. */
const url = process.env.SGC_IT_DATABASE_URL;
const part = (name: string) => url?.split(';').find((p) => p.startsWith(`${name}=`))?.slice(name.length + 1) ?? '';
const pool = new sql.ConnectionPool({
  server: url?.match(/\/\/([^:;]+)/)?.[1] ?? 'localhost', port: 1433, user: part('user'), password: part('password') || 'none', database: part('database'),
  options: { encrypt: true, trustServerCertificate: true },
});

vi.mock('../../../lib/prisma', async () => {
  const { PrismaClient } = await import('../../../app/generated/prisma');
  return { prisma: new PrismaClient({ datasources: { db: { url: process.env.SGC_IT_DATABASE_URL ?? 'sqlserver://localhost:1;database=x;user=x;password=x' } } }) };
});
vi.mock('../../../lib/mssqlPool', async () => ({ sql: (await import('mssql')).default, withMssqlPool: (work: (p: sql.ConnectionPool) => unknown) => work(pool) }));

import { prisma } from '../../../lib/prisma';
import { addMemory, applyAgentMemory, correctMemory, eraseMemory, listProjectMemory, memoryHistory } from '../../../lib/proyectos/project-memory';

const script = (file: 'TEST' | 'rollback') =>
  // eslint-disable-next-line security/detect-non-literal-fs-filename -- two fixed files of this repository
  readFileSync(new URL(`../../../prisma/manual/2026-12-25-project-memory-${file}.sql`, import.meta.url), 'utf8').replaceAll('KRONOSDB_PRUEBAS', part('database'));

describe.skipIf(!url)('Projects · memory · SQL Server integration', () => {
  const s = Date.now().toString(36);
  const owner = `owner.memory.${s}@gsslatam.com`;
  let project = 0;
  let conversation = 0;
  let agent = { id: 0, name: 'Agent IT' };
  const say = async (role: string) =>
    (await prisma.chatMessage.create({ data: { id_conversation: conversation, role, body: 'text', created_at: new Date() } })).id;
  const fact = (body: string) => ({ kind: 'fact' as const, body, responsible: null, date: '2026-12-30' });

  beforeAll(async () => {
    await pool.connect();
    await pool.request().batch(script('TEST'));
    await pool.request().batch(script('TEST'));
    const company = await prisma.company.create({ data: { company: `MEMORY-IT-${s}` } });
    const user = await prisma.user.create({ data: { email: owner, name: 'Owner IT', isActive: true } });
    const a = await prisma.agent.create({ data: { code: `memory-it-${s}`, display_name: agent.name } });
    agent = { ...agent, id: a.id_agent };
    project = (await prisma.chatProject.create({ data: { name: 'Memory IT', id_agent: a.id_agent, id_company: company.id_company, profile: 'sin-conectores', created_by: user.id } })).id_project;
    conversation = (await prisma.chatConversation.create({ data: { id_user: user.id, id_agent: a.id_agent, id_project: project, kind: 'project', title: 'Thread IT' } })).id;
  });

  afterAll(async () => {
    await pool.request().batch(script('rollback'));
    await pool.close();
    await prisma.$disconnect();
  });

  it('keeps the words of a person until a later message of a person', async () => {
    await addMemory(project, fact('The delivery takes 10 days'), owner);
    const [item] = await listProjectMemory(project);
    expect(item).toMatchObject({ body: 'The delivery takes 10 days', date: '2026-12-30', author: 'Owner IT', byAgent: false });
    expect(Math.abs(Date.parse(item!.createdAt) - Date.now())).toBeLessThan(60_000);

    const replace = async (messageId: number) => applyAgentMemory(project, conversation, agent, [{ op: 'add', ...fact('The delivery takes 20 days'), replaces: item!.id, messageId }]);
    expect(await replace(await say('agent'))).toMatchObject({ added: 0, skipped: 1 });
    expect(await replace(await say('user'))).toMatchObject({ added: 1, replaced: 1, skipped: 0 });
    expect((await listProjectMemory(project)).map((m) => m.body)).toEqual(['The delivery takes 20 days']);
  });

  it('erases the text for ever, also in the history, and keeps who did it', async () => {
    const [item] = await listProjectMemory(project);
    await correctMemory(project, item!.id, fact('The delivery takes 25 days'), owner);
    await eraseMemory(project, item!.id, owner);

    const stored = JSON.stringify([
      (await pool.request().input('p', sql.Int, project).query('SELECT body, responsible FROM dbo.chat_project_memory WHERE id_project = @p')).recordset,
      (await pool.request().input('p', sql.Int, project).query('SELECT before_text, after_text FROM dbo.chat_project_memory_log WHERE id_project = @p')).recordset,
    ]);
    expect(stored).not.toMatch(/2[05] days/);
    expect(stored).toContain('10 days');
    expect((await listProjectMemory(project, true)).map((m) => m.id)).not.toContain(item!.id);
    expect((await memoryHistory(project))[0]).toMatchObject({ action: 'erased', before: null, after: null, who: 'Owner IT' });
    await expect(eraseMemory(project, item!.id, owner)).rejects.toMatchObject({ status: 404 });

    const again = [{ op: 'add' as const, ...fact('The delivery takes 25 days'), replaces: null, messageId: item!.idMessage! }];
    expect(await applyAgentMemory(project, conversation, agent, again)).toMatchObject({ added: 0, skipped: 1 });
  });

  it('puts the changes of one project one after the other', async () => {
    const messageId = await say('user');
    const turn = () => applyAgentMemory(project, conversation, agent, [{ op: 'add', ...fact('The office opens at 7'), replaces: null, messageId }]);
    const results = await Promise.all([turn(), turn(), turn()]);
    expect(results.reduce((n, r) => n + r.added, 0)).toBe(1);
  });
});
