/**
 * proyecto_actualizar / proyecto_miembros (2026-12-17) · REAL SQL against SQL Server: the turn, the project
 * load with its gates, the confirmation, the UPDATE/INSERT/DELETE and the append-only audit row run as is
 * on the migrated database, and the owner / reader rules hold.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PrismaClient } from '../../app/generated/prisma/index.js';
import { setPrisma } from '../src/db.js';
import { PROJECT_ADMIN_CODES, type AuthScope } from '../src/auth.js';
import { runMemberChange, runProjectUpdate } from '../src/tools/projectAdmin.js';

const url = process.env.SGC_IT_DATABASE_URL;

describe.skipIf(!url)('kronos-mcp · project administration · SQL Server integration', () => {
  const prisma = new PrismaClient({ datasources: { db: { url: url ?? '' } } });
  const s = Date.now().toString(36);
  let scope: AuthScope;
  let idProject = 0;
  let ownerChat = 0;
  let readerChat = 0;
  let thread = 0;
  let ownerId = '';
  let readerId = '';
  let guestId = '';
  const env = { MCP_PROJECT_ADMIN_TOOLS_DEFAULT: 'on' } as NodeJS.ProcessEnv;

  const say = async (conversation: number, author: string, body: string) =>
    (await prisma.chatMessage.create({ data: { id_conversation: conversation, role: 'user', body, id_user_author: author } })).id;

  beforeAll(async () => {
    setPrisma(prisma);
    const company = await prisma.company.create({ data: { company: `MCP-ADMIN-IT-${s}` } });
    const proc = await prisma.process.create({ data: { process: `Admin IT ${s}` } });
    const sub = await prisma.subprocess.create({ data: { subprocess: 'Orus Admin IT', subprocess_url: `/process/chat/orus-admin-it-${s}`, id_process: proc.id_process } });
    const module =
      (await prisma.subprocess.findFirst({ where: { subprocess_url: '/process/proyectos' } })) ??
      (await prisma.subprocess.create({ data: { subprocess: 'Proyectos', subprocess_url: '/process/proyectos', id_process: proc.id_process } }));
    const agent = await prisma.agent.create({ data: { code: `orus-admin-it-${s}`, display_name: 'Orus Admin IT', id_subprocess: sub.id_subprocess } });
    const person = async (tag: string) => {
      const u = await prisma.user.create({ data: { email: `${tag}.${s}@gsslatam.com`, name: `${tag} IT`, isActive: true } });
      const cu = await prisma.companyUser.create({ data: { id_company: company.id_company, id_user: u.id } });
      await prisma.subprocessUserCompany.create({ data: { id_subprocess: module.id_subprocess, id_company_user: cu.id_company_user } });
      await prisma.subprocessUserCompany.create({ data: { id_subprocess: sub.id_subprocess, id_company_user: cu.id_company_user } });
      return u.id;
    };
    ownerId = await person('owner');
    readerId = await person('reader');
    guestId = await person('guest');
    ownerChat = (await prisma.chatConversation.create({ data: { kind: 'direct', id_user: ownerId, id_agent: agent.id_agent, title: 'Orus' } })).id;
    readerChat = (await prisma.chatConversation.create({ data: { kind: 'direct', id_user: readerId, id_agent: agent.id_agent, title: 'Orus' } })).id;
    const p = await prisma.chatProject.create({
      data: {
        name: 'Admin IT',
        id_agent: agent.id_agent,
        id_company: company.id_company,
        profile: 'sin-conectores',
        created_by: ownerId,
        start_date: new Date('2026-12-01T00:00:00Z'),
        planned_end_date: new Date('2027-01-31T00:00:00Z'),
        status: 'in_progress',
      },
    });
    idProject = p.id_project;
    await prisma.chatProjectMember.create({ data: { id_project: idProject, id_user: ownerId, role: 'owner' } });
    await prisma.chatProjectMember.create({ data: { id_project: idProject, id_user: readerId, role: 'reader' } });
    thread = (await prisma.chatConversation.create({ data: { kind: 'project', id_user: ownerId, id_agent: agent.id_agent, id_project: idProject, title: 'Hilo' } })).id;
    scope = { agent: agent.code, role: 'reader', allCompanies: false, companyIds: [company.id_company], agentCode: agent.code, allowedTools: [...PROJECT_ADMIN_CODES] };
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it('owner: preview writes nothing; the confirmation applies the change and audits it once', async () => {
    const ask = await say(ownerChat, ownerId, 'Ponga el avance en 60 y prioridad alta');
    const args = { conversation_id: ownerChat, message_id: ask, project_id: idProject, changes: { progress: 60, priority: 'high' as const } };
    const preview = await runProjectUpdate(scope, args, { env });
    if (preview.mode !== 'preview') throw new Error('expected a preview');
    expect((await prisma.chatProject.findUniqueOrThrow({ where: { id_project: idProject } })).progress_override).toBeNull();
    const ok = await say(ownerChat, ownerId, preview.confirmation_text);
    const applied = await runProjectUpdate(scope, { ...args, message_id: ok, confirm: true }, { env });
    expect(applied.mode).toBe('applied');
    const row = await prisma.chatProject.findUniqueOrThrow({ where: { id_project: idProject } });
    expect(row).toMatchObject({ progress_override: 60, priority: 'high', schedule_updated_by: ownerId, dates_suggested: false });
    const events = await prisma.chatProjectEvent.findMany({ where: { id_project: idProject, action: 'admin_aplicar' } });
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ entity: 'propuesta', via: 'mcp', id_user: ownerId });
    await expect(runProjectUpdate(scope, { ...args, message_id: ok, confirm: true }, { env })).rejects.toThrow();
  });

  it('reader: denied, nothing changes, the denial is audited', async () => {
    const ask = await say(readerChat, readerId, 'Cambie el estado a en pausa');
    await expect(runProjectUpdate(scope, { conversation_id: readerChat, message_id: ask, project_id: idProject, changes: { status: 'on_hold' } }, { env })).rejects.toThrow(/lector/);
    expect((await prisma.chatProject.findUniqueOrThrow({ where: { id_project: idProject } })).status).toBe('in_progress');
    expect(await prisma.chatProjectEvent.count({ where: { id_project: idProject, action: 'admin_denegar', id_user: readerId } })).toBe(1);
  });

  it('from a thread of the project: the owner adds a member, then changes the role and removes it', async () => {
    const guestEmail = `guest.${s}@gsslatam.com`;
    const flow = async (action: 'add' | 'change_role' | 'remove', role?: 'editor' | 'reader') => {
      const ask = await say(thread, ownerId, `Miembros: ${action}`);
      const args = { conversation_id: thread, message_id: ask, project_id: idProject, action, member_email: guestEmail, ...(role ? { role } : {}) };
      const preview = await runMemberChange(scope, args, { env });
      if (preview.mode !== 'preview') throw new Error('expected a preview');
      const ok = await say(thread, ownerId, preview.confirmation_text);
      return runMemberChange(scope, { ...args, message_id: ok, confirm: true }, { env });
    };
    await flow('add', 'reader');
    expect(await prisma.chatProjectMember.findFirst({ where: { id_project: idProject, id_user: guestId } })).toMatchObject({ role: 'reader', added_by: ownerId });
    await flow('change_role', 'editor');
    expect(await prisma.chatProjectMember.findFirst({ where: { id_project: idProject, id_user: guestId } })).toMatchObject({ role: 'editor' });
    await flow('remove');
    expect(await prisma.chatProjectMember.findFirst({ where: { id_project: idProject, id_user: guestId } })).toBeNull();
    expect(await prisma.chatProjectEvent.count({ where: { id_project: idProject, action: 'admin_aplicar' } })).toBe(4);
  });
});
