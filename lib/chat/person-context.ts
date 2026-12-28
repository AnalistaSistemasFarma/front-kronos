import 'server-only';
import { Prisma } from '../../app/generated/prisma';
import { prisma } from '../prisma';
import { readAgentOwnerIds } from '../avatar/responsables';
import { archivosParaAgente } from '../proyectos/matrices';
import { cronogramaParaAgente } from '../proyectos/cronograma';
import { projectBrief } from '../proyectos/project-brief';
import { effectiveProgress, PROJECT_STATUS_LABELS, statusFromDb } from '../proyectos/schedule-rules';
import { type ChatAgentIdentity, resolveAgentConversation } from './agent-auth';
import { hideSecrets } from './hide-secrets';
import { projectModuleCompanies } from './projects';

/**
 * ONE AGENT, ONE PERSON (2026-12-26): what an agent and the person who writes have in common in other places. In a project, the
 * direct chat of that person with the agent; in the direct chat, the projects of that person where the agent works.
 *
 * The person is the author of the MESSAGE that the agent answers. The caller sends the conversation and the message, never a
 * person: the message must exist in that conversation, be recent and be written by an active person, and the conversation must be
 * one of the agent of the key. The direct chat is always the one of that person with that agent. A project needs the person as a
 * member, except for the owner of the agent and for administrators, who read every project of the agent (rule of 2026-12-02).
 *
 * The ids of the turn must come from the CODE of the bridge or of the runtime, never from an argument of the model. A bridge that
 * confirms a message when its turn ends also asks for `open`: then an id that was already answered, or one behind the message of
 * another person, is refused.
 */

const MAX_TURN_HOURS = 72;
const MAX_ROWS = 60;
const DIGEST_MESSAGES = 14;
const DIGEST_PROJECTS = 12;
const DIGEST_CHARS = 500;
const MESSAGE_CHARS = 4000;
/** A search looks at so many messages, the newest first, so its cost has a limit. `next` goes on from there. */
const SEARCH_WINDOW = 4000;
const MAX_THREADS = 400;

export interface TurnPerson {
  id: string;
  name: string;
  email: string;
  /** Why the person reads every project of the agent, or null. */
  elevated: 'admin' | 'owner' | null;
  /** The conversation of the turn. */
  idConversation: number;
  /** The project of the conversation, or null in the direct chat. */
  idProject: number | null;
}

const isAdmin = (role: string | null | undefined) => ['admin', 'super_user'].includes((role ?? '').trim().toLowerCase());
const cut = (raw: string, size: number) => {
  const text = hideSecrets(raw);
  return text.length > size ? `${text.slice(0, size)} [...]` : text;
};

/** Waiting for this agent, and no earlier message of another author waits. */
async function isOpen(agent: ChatAgentIdentity, idConversation: number, idMessage: number, idUser: string): Promise<boolean> {
  const waiting = { OR: [{ delivered_at: null, conversation: { id_agent: agent.idAgent } }, { deliveries: { some: { id_agent: agent.idAgent, delivered_at: null } } }] };
  const rows = await prisma.chatMessage.findMany({
    where: { id_conversation: idConversation, role: 'user', id: { lte: idMessage }, created_at: { gt: new Date(Date.now() - MAX_TURN_HOURS * 3_600_000) }, ...waiting },
    select: { id: true, id_user_author: true }, orderBy: { id: 'desc' }, take: 50,
  });
  return rows[0]?.id === idMessage && rows.every((m) => m.id_user_author === idUser);
}

export async function personOfTurn(agent: ChatAgentIdentity, idConversation: number, idMessage: number, open = false): Promise<TurnPerson | null> {
  if (![idConversation, idMessage].every((n) => Number.isInteger(n) && n > 0)) return null;
  const conversation = await resolveAgentConversation(agent.idAgent, idConversation, agent.scope);
  if (!conversation || conversation.kind === 'group') return null;
  const message = await prisma.chatMessage.findFirst({
    where: { id: idMessage, id_conversation: idConversation, role: 'user', created_at: { gt: new Date(Date.now() - MAX_TURN_HOURS * 3_600_000) } },
    select: { userAuthor: { select: { id: true, name: true, email: true, role: true, isActive: true } } },
  });
  const author = message?.userAuthor;
  if (!author || !author.isActive || author.role === 'supplier') return null;
  if (conversation.kind === 'direct' && conversation.idUser !== author.id) return null;
  if (conversation.kind === 'project' && (await prisma.chatProjectMember.count({ where: { id_project: conversation.idProject, id_user: author.id } })) === 0) return null;
  if (open && !(await isOpen(agent, idConversation, idMessage, author.id))) return null;
  const elevated = isAdmin(author.role) ? 'admin' : (await readAgentOwnerIds(author.email, [agent.idAgent])).has(agent.idAgent) ? 'owner' : null;
  return { id: author.id, name: (author.name || author.email).trim(), email: author.email, elevated, idConversation, idProject: conversation.kind === 'project' ? conversation.idProject : null };
}

const messageSelect = {
  id: true, role: true, body: true, created_at: true, id_conversation: true,
  userAuthor: { select: { name: true, email: true } },
  agentAuthor: { select: { display_name: true } },
  attachments: { select: { file_name: true } },
} as const;

interface MessageRow {
  id: number;
  role: string;
  body: string;
  created_at: Date;
  id_conversation: number;
  userAuthor: { name: string | null; email: string } | null;
  agentAuthor: { display_name: string } | null;
  attachments: { file_name: string }[];
}

const toMessage = (m: MessageRow, size: number) => ({
  id: m.id, at: m.created_at.toISOString(), role: m.role, author: (m.userAuthor?.name || m.userAuthor?.email || m.agentAuthor?.display_name || 'Sin autor').trim(),
  body: cut(m.body, size), files: m.attachments.map((a) => a.file_name),
});

const like = (word: string) => `%${word.replace(/[\\%_[]/g, (c) => `\\${c}`)}%`;

interface Page {
  messages: Array<ReturnType<typeof toMessage> & { idConversation: number }>;
  /** Ask again with `before` = next to go further back. null: nothing older. */
  next: number | null;
}

/** The newest page, in reading order. With `text`, only the messages that have every word, without looking at accents. */
async function messages(conversations: number[], text: string, o: { before?: number | null; since?: number | null; size: number; take?: number }): Promise<Page> {
  const take = o.take ?? MAX_ROWS;
  if (conversations.length === 0) return { messages: [], next: null };
  const words = [...new Set(text.split(/\s+/).filter((w) => w.length > 1))].slice(0, 6);
  let ids: number[] | null = null;
  let next: number | null = null;
  if (words.length > 0) {
    const found = await prisma.$queryRaw<Array<{ id: number; oldest: number; looked: number }>>(Prisma.sql`
      SELECT TOP (${take}) w.id, w.oldest, w.looked FROM (
        SELECT x.id, x.body, MIN(x.id) OVER () AS oldest, COUNT(*) OVER () AS looked FROM (
          SELECT TOP (${SEARCH_WINDOW}) m.id, m.body FROM dbo.chat_message m
          WHERE m.id_conversation IN (${Prisma.join(conversations)}) AND m.role IN ('user', 'agent') AND m.id < ${o.before ?? 2147483647}
          ORDER BY m.id DESC) x) w
      WHERE ${Prisma.join(words.map((w) => Prisma.sql`w.body COLLATE Latin1_General_CI_AI LIKE ${like(w)} ESCAPE '\\'`), ' AND ')}
      ORDER BY w.id DESC`);
    ids = found.map((f) => Number(f.id));
    next = found.length === take ? ids[ids.length - 1] : found[0] && Number(found[0].looked) >= SEARCH_WINDOW ? Number(found[0].oldest) : null;
    if (ids.length === 0) return { messages: [], next: null };
  }
  const rows = (await prisma.chatMessage.findMany({
    where: ids ? { id: { in: ids } } : { id_conversation: { in: conversations }, role: { in: ['user', 'agent'] }, id: { ...(o.before ? { lt: o.before } : {}), ...(o.since ? { gt: o.since } : {}) } },
    orderBy: { id: 'desc' }, take, select: messageSelect,
  })) as MessageRow[];
  if (!ids && rows.length === take) next = rows[rows.length - 1].id;
  return { messages: rows.reverse().map((m) => ({ ...toMessage(m, o.size), idConversation: m.id_conversation })), next };
}

/** The open direct chat of that person with that agent. */
async function directOf(agent: ChatAgentIdentity, person: TurnPerson): Promise<number[]> {
  const rows = await prisma.chatConversation.findMany({ where: { kind: 'direct', id_agent: agent.idAgent, id_user: person.id, archived: false }, orderBy: { id: 'desc' }, take: 3, select: { id: true } });
  return rows.map((c) => c.id);
}

async function projectsWhere(agent: ChatAgentIdentity, person: TurnPerson) {
  const base = { archived: false, agents: { some: { id_agent: agent.idAgent } } };
  if (person.elevated) return base;
  if ((await projectModuleCompanies(person.id)).length === 0) return null;
  return { ...base, members: { some: { id_user: person.id } } };
}

const READ_KINDS = { state: 'estado del proyecto', messages: 'mensajes de los hilos', files: 'archivos' } as const;
type ReadKind = keyof typeof READ_KINDS;
const READ_SESSION_MINUTES = 60;
const logging = new Map<string, Promise<void>>();

/**
 * The owner of the agent or an administrator read a project without being a member: the members see it in the log of the project.
 * One line for each read session (person, agent, project and conversation, for an hour). The line grows with each new kind of data.
 * If the line cannot be written, the data is not delivered.
 */
async function logReading(agent: ChatAgentIdentity, person: TurnPerson, idProject: number, kind: ReadKind): Promise<void> {
  const conversation = person.idConversation;
  const key = `${agent.idAgent}:${person.id}:${conversation}:${idProject}`;
  const write = async () => {
    const same = { id_project: idProject, entity: 'concesion', action: 'leer', via: 'puente', id_user: person.id, id_agent: agent.idAgent }; // english-check-ignore: stored values of the audit
    const recent = await prisma.chatProjectEvent.findMany({ where: { ...same, created_at: { gt: new Date(Date.now() - READ_SESSION_MINUTES * 60_000) } }, orderBy: { id_event: 'desc' }, take: 10, select: { id_event: true, changes: true } });
    const session = recent.map((r) => ({ id: r.id_event, ...(JSON.parse(r.changes ?? '{}') as { conversation?: number; kinds?: ReadKind[] }) })).find((r) => r.conversation === conversation);
    const kinds = session?.kinds ?? [];
    if (kinds.includes(kind)) return;
    const all = [...kinds, kind];
    const data = {
      detail: `Agente ${agent.code} leyó ${all.map((k) => READ_KINDS[k]).join(', ')} desde otra conversación, para ${person.name} (${person.elevated === 'admin' ? 'administrador' : 'responsable del agente'})`.slice(0, 1000),
      changes: JSON.stringify({ conversation, kinds: all }),
    };
    if (session) await prisma.chatProjectEvent.update({ where: { id_event: session.id }, data });
    else await prisma.chatProjectEvent.create({ data: { ...same, ...data } });
  };
  // Two tools of one turn can read the same project at once: one after the other, so they share the line.
  const mine = (logging.get(key) ?? Promise.resolve()).catch(() => undefined).then(write);
  logging.set(key, mine);
  try {
    await mine;
  } finally {
    if (logging.get(key) === mine) logging.delete(key);
  }
}

async function projects(agent: ChatAgentIdentity, person: TurnPerson, take: number) {
  const where = await projectsWhere(agent, person);
  if (!where) return [];
  const rows = await prisma.chatProject.findMany({
    where: { ...where, ...(person.idProject ? { id_project: { not: person.idProject } } : {}) },
    orderBy: { updated_at: 'desc' }, take,
    select: {
      id_project: true, name: true, status: true, planned_end_date: true, progress_override: true, updated_at: true, company: { select: { company: true } },
      _count: { select: { members: true, files: true, conversations: true } },
      conversations: { where: { archived: false }, orderBy: { last_message_at: 'desc' }, take: 3, select: { id: true, title: true, last_message_at: true } },
    },
  });
  return rows.map((p) => ({
    idProject: p.id_project, name: p.name, company: p.company.company.trim(), status: PROJECT_STATUS_LABELS[statusFromDb(p.status)],
    progress: effectiveProgress({ status: statusFromDb(p.status), progressOverride: p.progress_override, computedProgress: null }),
    plannedEndDate: p.planned_end_date?.toISOString().slice(0, 10) ?? null, members: p._count.members, files: p._count.files,
    lastActivity: (p.conversations[0]?.last_message_at ?? p.updated_at).toISOString(),
    threads: p.conversations.map((c) => ({ id: c.id, title: c.title ?? 'Sin título' })),
  }));
}

/** Short, for every turn. Without texts of other people: the last messages of each project are the ones of this person and of the agent. */
export async function personDigest(agent: ChatAgentIdentity, person: TurnPerson, since: number | null = null) {
  const list = await projects(agent, person, DIGEST_PROJECTS);
  const [chat, own, readers] = await Promise.all([
    person.idProject ? messages(await directOf(agent, person), '', { since, size: DIGEST_CHARS, take: DIGEST_MESSAGES }) : { messages: [] },
    prisma.chatMessage.findMany({
      where: { role: 'user', id_user_author: person.id, conversation: { kind: 'project', archived: false, id_agent: agent.idAgent, id_project: { in: list.map((p) => p.idProject) } } },
      orderBy: { id: 'desc' }, take: 24, select: { ...messageSelect, conversation: { select: { id_project: true, title: true } } },
    }),
    person.idProject ? prisma.chatProjectMember.count({ where: { id_project: person.idProject } }) : 1,
  ]);
  return {
    person: { name: person.name, email: person.email }, everyProject: person.elevated !== null, otherReaders: Math.max(0, readers - 1), chat: chat.messages,
    projects: list.map((p) => ({
      ...p,
      lastFromPerson: own.filter((m) => m.conversation.id_project === p.idProject).slice(0, 3).reverse()
        .map((m) => ({ at: m.created_at.toISOString(), thread: m.conversation.title ?? 'Sin título', body: cut(m.body, 200) })),
    })),
  };
}

export const personChat = async (agent: ChatAgentIdentity, person: TurnPerson, text: string, before: number | null) =>
  messages(await directOf(agent, person), text, { before, size: MESSAGE_CHARS });

export const personProjects = (agent: ChatAgentIdentity, person: TurnPerson) => projects(agent, { ...person, idProject: null }, 100);

/** One project that the person may read. */
export async function personProject(agent: ChatAgentIdentity, person: TurnPerson, idProject: number) {
  const where = await projectsWhere(agent, person);
  const p = where && (await prisma.chatProject.findFirst({
    where: { ...where, id_project: idProject },
    select: {
      id_project: true, name: true, description: true, instructions: true, members: { where: { id_user: person.id }, select: { role: true } },
      files: { select: { id_project_file: true, file_name: true, folder_path: true, size_bytes: true }, orderBy: { id_project_file: 'desc' }, take: 200 },
    },
  }));
  if (!p) return null;
  if (p.members.length === 0) await logReading(agent, person, idProject, 'state');
  const [brief, schedule, matrices] = await Promise.all([projectBrief(idProject, 0), cronogramaParaAgente(idProject), archivosParaAgente(idProject)]);
  return {
    idProject: p.id_project, name: p.name, description: p.description, instructions: p.instructions, brief, schedule,
    files: [...p.files.map((f) => ({ id: f.id_project_file, fileName: f.file_name, folderPath: f.folder_path, sizeBytes: f.size_bytes })), ...matrices.map((m) => ({ id: m.id, fileName: m.fileName }))],
  };
}

/** Messages of the threads of the projects that the person may read: one project, one thread, or all of them. */
export async function personProjectMessages(agent: ChatAgentIdentity, person: TurnPerson, o: { idProject: number | null; idThread: number | null; text: string; before: number | null }) {
  const where = await projectsWhere(agent, person);
  if (!where) return { messages: [], next: null };
  const threads = await prisma.chatConversation.findMany({
    where: { kind: 'project', archived: false, ...(o.idThread ? { id: o.idThread } : {}), project: { ...where, ...(o.idProject ? { id_project: o.idProject } : {}) } },
    orderBy: { last_message_at: 'desc' }, take: MAX_THREADS, select: { id: true, title: true, project: { select: { id_project: true, name: true, members: { where: { id_user: person.id }, select: { role: true } } } } },
  });
  const page = await messages(threads.map((t) => t.id), o.text, { before: o.before, size: o.idThread ? MESSAGE_CHARS : 1200 });
  const names = new Map(threads.map((t) => [t.id, t]));
  const foreign = page.messages.map((m) => names.get(m.idConversation)?.project).filter((p) => p && p.members.length === 0).map((p) => p!.id_project);
  for (const idProject of new Set(foreign)) await logReading(agent, person, idProject, 'messages');
  return { ...page, messages: page.messages.map((m) => ({ ...m, thread: names.get(m.idConversation)?.title ?? 'Sin título', idProject: names.get(m.idConversation)?.project?.id_project ?? null, project: names.get(m.idConversation)?.project?.name ?? null })) };
}

/** A file of a project that the person may read, or null. */
export async function personProjectFile(agent: ChatAgentIdentity, person: TurnPerson, idFile: number) {
  const where = await projectsWhere(agent, person);
  const file = where && (await prisma.chatProjectFile.findFirst({
    where: { id_project_file: idFile, project: where },
    select: { file_name: true, content_type: true, onedrive_item_id: true, id_project: true, project: { select: { members: { where: { id_user: person.id }, select: { role: true } } } } },
  }));
  if (!file) return null;
  if (file.project.members.length === 0) await logReading(agent, person, file.id_project, 'files');
  return file;
}
