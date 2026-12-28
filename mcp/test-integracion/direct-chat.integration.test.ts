/**
 * Direct chat inside a project · REAL SQL against SQL Server. Everything runs in ONE transaction that is
 * rolled back, so the database keeps no row of this test.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Prisma, PrismaClient } from '../../app/generated/prisma/index.js';
import { directChatDigest, directConversationOf, readDirectChat, resolveWriter, searchDirectChat, type DirectChatDb } from '../src/directChatCore.js';
import { assertReadOnlySql } from '../src/readonly.js';

const url = process.env.SGC_IT_DATABASE_URL;

describe.skipIf(!url)('direct chat inside a project · SQL Server integration', () => {
  const prisma = new PrismaClient({ datasources: { db: { url: url ?? '' } } });
  let tx: Prisma.TransactionClient;
  let release: () => void = () => undefined;
  let finished: Promise<unknown> = Promise.resolve();
  const db: DirectChatDb<Prisma.Sql> = {
    sql: (strings, ...values) => Prisma.sql(strings as readonly string[], ...values),
    query: (query) => {
      assertReadOnlySql(query.sql);
      return tx.$queryRaw(query);
    },
  };
  let agent = 0;
  let otherAgent = 0;
  let thread = 0;
  let group = 0;
  let directA = 0;
  let directB = 0;
  let a = '';
  let b = '';
  let outsider = '';

  const say = async (conversation: number, author: string | null, body: string, extra: Record<string, unknown> = {}) =>
    (await tx.chatMessage.create({ data: { id_conversation: conversation, role: author ? 'user' : 'agent', body, id_user_author: author, id_agent_author: author ? null : agent, ...extra } })).id;
  const confirm = (id: number) => tx.chatMessage.update({ where: { id }, data: { delivered_at: new Date() } });
  const writer = (idConversation: number, idMessage: number, idAgent = agent) => resolveWriter(db, { idAgent, idConversation, idMessage });

  beforeAll(async () => {
    const ready = new Promise<void>((resolve, reject) => {
      finished = prisma
        .$transaction(
          async (t) => {
            tx = t;
            resolve();
            await new Promise<void>((done) => (release = done));
            throw new Error('rollback');
          },
          { timeout: 110_000, maxWait: 20_000 }
        )
        .catch((err: Error) => {
          if (err.message !== 'rollback') reject(err);
        });
    });
    await ready;
    const s = Date.now().toString(36);
    const company = await tx.company.create({ data: { company: `DIRECT-IT-${s}` } });
    const proc = await tx.process.create({ data: { process: `Direct IT ${s}` } });
    const newAgent = async (code: string) => {
      const sub = await tx.subprocess.create({ data: { subprocess: code, subprocess_url: `/process/chat/${code}`, id_process: proc.id_process } });
      return (await tx.agent.create({ data: { code, display_name: code, id_subprocess: sub.id_subprocess } })).id_agent;
    };
    agent = await newAgent(`direct-it-${s}`);
    otherAgent = await newAgent(`direct-it2-${s}`);
    const person = async (tag: string) => (await tx.user.create({ data: { email: `${tag}.${s}@example.com`, name: `${tag} IT`, isActive: true } })).id;
    a = await person('ana');
    b = await person('beto');
    outsider = await person('omar');
    const direct = async (idUser: string, idAgent = agent) => (await tx.chatConversation.create({ data: { kind: 'direct', id_user: idUser, id_agent: idAgent, title: 'Direct IT' } })).id;
    directA = await direct(a);
    directB = await direct(b);
    const directAOther = await direct(a, otherAgent);
    const project = await tx.chatProject.create({ data: { name: 'Direct IT', id_agent: agent, id_company: company.id_company, profile: 'sin-conectores', created_by: a } });
    await tx.chatProjectAgent.create({ data: { id_project: project.id_project, id_agent: agent, added_by: a } });
    for (const [idUser, role] of [[a, 'owner'], [b, 'member']] as const) await tx.chatProjectMember.create({ data: { id_project: project.id_project, id_user: idUser, role, added_by: a } });
    thread = (await tx.chatConversation.create({ data: { kind: 'project', id_user: a, id_agent: agent, title: 'Thread IT', id_project: project.id_project } })).id;
    group = (await tx.chatConversation.create({ data: { kind: 'group', id_user: a, id_agent: agent, title: 'Group IT' } })).id;
    for (let i = 1; i <= 45; i += 1) await say(directA, i % 2 ? a : null, i === 7 ? 'El código del envío es NARANJA_7 100% listo' : `mensaje de ana ${i}`);
    await say(directB, b, 'Asunto privado de beto NARANJA_7');
    await say(directAOther, a, 'NARANJA_7 con otro agente');
  }, 120_000);

  afterAll(async () => {
    release();
    await finished;
    await prisma.$disconnect();
  });

  it('the author of the open message is the person, and gets only the own chat', async () => {
    const id = await say(thread, a, 'use lo que hablamos');
    const turn = await writer(thread, id);
    expect(turn).toEqual({ writer: { idUser: a, name: 'ana IT' }, reason: null });
    expect(await directConversationOf(db, agent, a)).toBe(directA);
    const found = await searchDirectChat(db, directA, { text: 'naranja_7 codigo' });
    expect(found.messages.map((m) => m.text)).toEqual(['El código del envío es NARANJA_7 100% listo']);
    expect((await searchDirectChat(db, directA, { text: 'naranja%7' })).messages).toEqual([]);
    const digest = await directChatDigest(db, { idAgent: agent, writer: turn.writer! });
    expect(digest!.messages.at(-1)!.text).toBe('mensaje de ana 45');
    expect(JSON.stringify(digest)).not.toContain('beto');
    expect((await directChatDigest(db, { idAgent: agent, writer: turn.writer!, since: digest!.lastId }))!.messages).toEqual([]);
    await confirm(id);
    expect((await writer(thread, id)).reason).toMatch(/already confirmed/);
  });

  it('a second member cannot be used in the turn of the first', async () => {
    const first = await say(thread, a, 'primero');
    const second = await say(thread, b, 'segundo');
    expect((await writer(thread, first)).writer!.idUser).toBe(a);
    expect((await writer(thread, second)).reason).toMatch(/another author/);
    await confirm(first);
    expect((await writer(thread, first)).reason).toMatch(/already confirmed/);
    const turn = await writer(thread, second);
    expect(turn.writer!.idUser).toBe(b);
    expect(await directConversationOf(db, agent, turn.writer!.idUser)).toBe(directB);
    await confirm(second);
  });

  it('refuses wrong ids, groups, direct chats, old messages, other agents and people outside the project', async () => {
    const id = await say(thread, a, 'actual');
    const reason = async (conversation: number, message: number, idAgent = agent) => (await writer(conversation, message, idAgent)).reason;
    expect(await reason(thread, id)).toBeNull();
    expect(await reason(directA, id)).toMatch(/not found/);
    expect(await reason(thread, id + 100_000)).toMatch(/not found/);
    expect(await reason(thread, -1)).toMatch(/invalid/);
    expect(await reason(thread, id, otherAgent)).not.toBeNull();
    expect(await reason(group, await say(group, a, 'en grupo'))).toMatch(/kind group/);
    expect(await reason(directA, await say(directA, a, 'en directo'))).toMatch(/kind direct/);
    await confirm(id);
    expect(await reason(thread, await say(thread, null, 'de un agente'))).toMatch(/person/);
    const old = await say(thread, a, 'viejo', { created_at: new Date(Date.now() - 7 * 3_600_000) });
    expect(await reason(thread, old)).toMatch(/old/);
    await confirm(old);
    const outside = await say(thread, outsider, 'ajeno');
    expect(await reason(thread, outside)).toMatch(/not a member/);
    await confirm(outside);
  });

  it('a mentioned agent proves the turn with its own delivery', async () => {
    const id = await say(thread, a, '@otro', { delivered_at: new Date() });
    await tx.chatMessageDelivery.create({ data: { id_message: id, id_agent: agent } });
    expect((await writer(thread, id)).writer!.idUser).toBe(a);
    await tx.chatMessageDelivery.updateMany({ where: { id_message: id, id_agent: agent }, data: { delivered_at: new Date() } });
    expect((await writer(thread, id)).reason).toMatch(/already confirmed/);
  });

  it('pages back to the first message without gaps', async () => {
    const seen: number[] = [];
    let beforeId: number | undefined;
    for (let page = 0; page < 10; page += 1) {
      const r = await readDirectChat(db, directA, { limit: 20, beforeId });
      seen.unshift(...r.messages.map((m) => m.id));
      if (r.nextBeforeId === null) break;
      beforeId = r.nextBeforeId;
    }
    const total = await tx.chatMessage.count({ where: { id_conversation: directA } });
    expect(seen.length).toBe(total);
    expect(new Set(seen).size).toBe(total);
    const found: number[] = [];
    beforeId = undefined;
    for (let page = 0; page < 10; page += 1) {
      const r = await searchDirectChat(db, directA, { text: 'mensaje ana', limit: 20, beforeId });
      found.push(...r.messages.map((m) => m.id));
      if (r.nextBeforeId === null) break;
      beforeId = r.nextBeforeId;
    }
    expect(new Set(found).size).toBe(44);
  });
});
