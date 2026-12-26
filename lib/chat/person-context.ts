import 'server-only';
import { prisma } from '../prisma';
import { readAgentOwnerIds } from '../avatar/responsables';
import { archivosParaAgente } from '../proyectos/matrices';
import { cronogramaParaAgente } from '../proyectos/cronograma';
import { projectBrief } from '../proyectos/project-brief';
import { effectiveProgress, PROJECT_STATUS_LABELS, statusFromDb } from '../proyectos/schedule-rules';
import { type ChatAgentIdentity, resolveAgentConversation } from './agent-auth';
import { projectModuleCompanies } from './projects';

/**
 * ONE AGENT, ONE PERSON (2026-12-26): what an agent and the person who writes have in common in other places. In a project, the
 * direct chat of that person with the agent; in the direct chat, the projects of that person where the agent works.
 *
 * The person is the author of the MESSAGE that the agent answers. The caller sends the conversation and the message, never a
 * person: the message must exist in that conversation, be recent and be written by an active person, and the conversation must be
 * one of the agent of the key. The direct chat is always the one of that person with that agent. A project needs the person as a
 * member, except for the owner of the agent and for administrators, who read every project of the agent (rule of 2026-12-02).
 */

const MAX_TURN_HOURS = 72;
const MAX_ROWS = 60;
const DIGEST_MESSAGES = 14;
const DIGEST_PROJECTS = 12;
const DIGEST_CHARS = 500;
const MESSAGE_CHARS = 4000;

export interface TurnPerson {
  id: string;
  name: string;
  email: string;
  /** Why the person reads every project of the agent, or null. */
  elevated: 'admin' | 'owner' | null;
  /** The project of the conversation, or null in the direct chat. */
  idProject: number | null;
}

const isAdmin = (role: string | null | undefined) => ['admin', 'super_user'].includes((role ?? '').trim().toLowerCase());
const cut = (text: string, size: number) => (text.length > size ? `${text.slice(0, size)} [...]` : text);

export async function personOfTurn(agent: ChatAgentIdentity, idConversation: number, idMessage: number): Promise<TurnPerson | null> {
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
  const elevated = isAdmin(author.role) ? 'admin' : (await readAgentOwnerIds(author.email, [agent.idAgent])).has(agent.idAgent) ? 'owner' : null;
  return { id: author.id, name: (author.name || author.email).trim(), email: author.email, elevated, idProject: conversation.kind === 'project' ? conversation.idProject : null };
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

/** Messages, the newest page first and in reading order inside the page. Every word of `text` must be there. */
async function messages(conversation: object, text: string, before: number | null, size: number, take = MAX_ROWS) {
  const words = text.split(/\s+/).filter((w) => w.length > 1).slice(0, 8);
  const rows = (await prisma.chatMessage.findMany({
    where: { conversation, role: { in: ['user', 'agent'] }, ...(before ? { id: { lt: before } } : {}), AND: words.map((w) => ({ body: { contains: w } })) },
    orderBy: { id: 'desc' }, take, select: messageSelect,
  })) as MessageRow[];
  return rows.reverse().map((m) => ({ ...toMessage(m, size), idConversation: m.id_conversation }));
}

const directOf = (agent: ChatAgentIdentity, person: TurnPerson) => ({ kind: 'direct', id_agent: agent.idAgent, id_user: person.id });

async function projectsWhere(agent: ChatAgentIdentity, person: TurnPerson) {
  const base = { archived: false, agents: { some: { id_agent: agent.idAgent } } };
  if (person.elevated) return base;
  if ((await projectModuleCompanies(person.id)).length === 0) return null;
  return { ...base, members: { some: { id_user: person.id } } };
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
export async function personDigest(agent: ChatAgentIdentity, person: TurnPerson) {
  const list = await projects(agent, person, DIGEST_PROJECTS);
  const [chat, own, readers] = await Promise.all([
    person.idProject ? messages(directOf(agent, person), '', null, DIGEST_CHARS, DIGEST_MESSAGES) : [],
    prisma.chatMessage.findMany({
      where: { role: 'user', id_user_author: person.id, conversation: { kind: 'project', archived: false, id_agent: agent.idAgent, id_project: { in: list.map((p) => p.idProject) } } },
      orderBy: { id: 'desc' }, take: 24, select: { ...messageSelect, conversation: { select: { id_project: true, title: true } } },
    }),
    person.idProject ? prisma.chatProjectMember.count({ where: { id_project: person.idProject } }) : 1,
  ]);
  return {
    person: { name: person.name, email: person.email }, everyProject: person.elevated !== null, otherReaders: Math.max(0, readers - 1), chat,
    projects: list.map((p) => ({
      ...p,
      lastFromPerson: own.filter((m) => m.conversation.id_project === p.idProject).slice(0, 3).reverse()
        .map((m) => ({ at: m.created_at.toISOString(), thread: m.conversation.title ?? 'Sin título', body: cut(m.body, 200) })),
    })),
  };
}

export const personChat = (agent: ChatAgentIdentity, person: TurnPerson, text: string, before: number | null) =>
  messages(directOf(agent, person), text, before, MESSAGE_CHARS);

export const personProjects = (agent: ChatAgentIdentity, person: TurnPerson) => projects(agent, { ...person, idProject: null }, 100);

/** One project that the person may read. The reading of somebody who is not a member leaves a line in the project. */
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
  if (p.members.length === 0) {
    await prisma.chatProjectEvent.create({
      data: { id_project: idProject, entity: 'concesion', action: 'leer', via: 'puente', id_user: person.id, id_agent: agent.idAgent, // english-check-ignore: stored values of the audit
        detail: `Agente ${agent.code} leyó el proyecto desde otra conversación, para ${person.name} (${person.elevated === 'admin' ? 'administrador' : 'responsable del agente'})` },
    });
  }
  const [brief, schedule, matrices] = await Promise.all([projectBrief(idProject, 0), cronogramaParaAgente(idProject), archivosParaAgente(idProject)]);
  return {
    idProject: p.id_project, name: p.name, description: p.description, instructions: p.instructions, brief, schedule,
    files: [...p.files.map((f) => ({ id: f.id_project_file, fileName: f.file_name, folderPath: f.folder_path, sizeBytes: f.size_bytes })), ...matrices.map((m) => ({ id: m.id, fileName: m.fileName }))],
  };
}

/** Messages of the threads of the projects that the person may read: one project, one thread, or all of them. */
export async function personProjectMessages(agent: ChatAgentIdentity, person: TurnPerson, o: { idProject: number | null; idThread: number | null; text: string; before: number | null }) {
  const where = await projectsWhere(agent, person);
  if (!where) return [];
  const found = await messages(
    { kind: 'project', archived: false, ...(o.idThread ? { id: o.idThread } : {}), project: { ...where, ...(o.idProject ? { id_project: o.idProject } : {}) } }, o.text, o.before, o.idThread ? MESSAGE_CHARS : 1200
  );
  const threads = await prisma.chatConversation.findMany({
    where: { id: { in: [...new Set(found.map((m) => m.idConversation))] } }, select: { id: true, title: true, project: { select: { id_project: true, name: true } } },
  });
  const names = new Map(threads.map((t) => [t.id, t]));
  return found.map((m) => ({ ...m, thread: names.get(m.idConversation)?.title ?? 'Sin título', idProject: names.get(m.idConversation)?.project?.id_project ?? null, project: names.get(m.idConversation)?.project?.name ?? null }));
}

/** A file of a project that the person may read, or null. */
export async function personProjectFile(agent: ChatAgentIdentity, person: TurnPerson, idFile: number) {
  const where = await projectsWhere(agent, person);
  return where && prisma.chatProjectFile.findFirst({ where: { id_project_file: idFile, project: where }, select: { file_name: true, content_type: true, onedrive_item_id: true } });
}
