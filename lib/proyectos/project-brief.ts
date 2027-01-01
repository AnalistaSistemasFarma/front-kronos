import 'server-only';
import { hideSecrets } from '../chat/hide-secrets';
import { prisma } from '../prisma';
import { listProjectMemory } from './project-memory';
import type { MemoryItem } from './project-memory-rules';
import { computeScheduleProgress, effectiveProgress, PROJECT_STATUS_LABELS, statusFromDb } from './schedule-rules';

/**
 * What an agent of a project should know before each answer, besides the schedule, the files and the links: dates, state, roles,
 * memory, the other conversations and the last changes. Every member reads every conversation of the project, and so do its agents;
 * a removed (archived) conversation is not here. Passwords and keys that somebody pasted never travel to another conversation.
 * The runtime of the agent decides how much of this the model reads.
 */

const THREADS = 8;
const THREAD_MESSAGES = 4;
const MESSAGE_CHARS = 500;
const EVENTS = 40;
/** Size of the whole brief, in bytes of JSON. The memory leaves room for the other conversations. */
export const MAX_BRIEF_BYTES = 40_000;
const MAX_MEMORY_BYTES = 24_000;
const ROLES: Record<string, string> = { owner: 'dueño', editor: 'editor', reader: 'lector' };
const day = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : null);

export interface ProjectBrief {
  startDate: string | null;
  plannedEndDate: string | null;
  actualEndDate: string | null;
  status: string;
  progress: number;
  priority: string | null;
  members: Array<{ name: string; role: string }>;
  agents: Array<{ code: string; name: string }>;
  memory: Array<Pick<MemoryItem, 'id' | 'kind' | 'body' | 'responsible' | 'date' | 'idMessage' | 'conversationTitle' | 'author' | 'updatedBy' | 'updatedAt'>>;
  threads: Array<{ id: number; title: string; agent: string; lastMessageAt: string | null; messages: Array<{ id: number; author: string; at: string; body: string }> }>;
  events: Array<{ at: string; detail: string; by: string | null }>;
  /** True when something did not fit. `omitted` says how many of each list; the newest ones stay. */
  truncated: boolean;
  omitted: { memory: number; threads: number; events: number };
}

const bytes = (value: unknown) => Buffer.byteLength(JSON.stringify(value), 'utf8') + 1;

/** The lists come with the newest first. Order of importance: dates and people, memory, other conversations, last changes. */
export function fitBrief(full: Omit<ProjectBrief, 'truncated' | 'omitted'>): ProjectBrief {
  let left = MAX_BRIEF_BYTES - bytes({ ...full, memory: [], threads: [], events: [], truncated: true, omitted: { memory: 999, threads: 999, events: 999 } });
  const fill = <T>(list: T[], limit: number): T[] => {
    let room = Math.min(limit, left);
    const cut = list.findIndex((x) => (room -= bytes(x)) < 0);
    const kept = cut < 0 ? list : list.slice(0, cut);
    left -= kept.reduce((sum, x) => sum + bytes(x), 0);
    return kept;
  };
  const memory = fill(full.memory, MAX_MEMORY_BYTES);
  const threads = fill(full.threads, left);
  const events = fill(full.events, left);
  const omitted = { memory: full.memory.length - memory.length, threads: full.threads.length - threads.length, events: full.events.length - events.length };
  return { ...full, memory, threads, events, truncated: omitted.memory + omitted.threads + omitted.events > 0, omitted };
}

/** The mask goes before the cut: half a key must not pass. */
function excerpt(body: string): string {
  const text = hideSecrets(body);
  return text.length > MESSAGE_CHARS ? `${text.slice(0, MESSAGE_CHARS)} [...]` : text;
}

export async function projectBrief(idProject: number, idConversation: number): Promise<ProjectBrief | null> {
  const p = await prisma.chatProject.findUnique({
    where: { id_project: idProject },
    select: {
      start_date: true, planned_end_date: true, actual_end_date: true, status: true, progress_override: true, priority: true,
      members: { select: { role: true, user: { select: { name: true, email: true, isActive: true } } } },
      agents: { select: { agent: { select: { code: true, display_name: true } } } },
      tasks: { select: { start_date: true, end_date: true, status: true, progress: true, is_milestone: true } },
      conversations: {
        where: { archived: false, id: { not: idConversation } },
        orderBy: { last_message_at: 'desc' },
        take: THREADS,
        select: {
          id: true, title: true, last_message_at: true, agent: { select: { display_name: true } },
          messages: {
            where: { role: { in: ['user', 'agent'] } }, orderBy: { id: 'desc' }, take: THREAD_MESSAGES,
            select: { id: true, body: true, created_at: true, userAuthor: { select: { name: true } }, agentAuthor: { select: { display_name: true } } },
          },
        },
      },
    },
  });
  if (!p) return null;
  const [memory, events] = await Promise.all([
    listProjectMemory(idProject),
    prisma.chatProjectEvent.findMany({ where: { id_project: idProject }, orderBy: { id_event: 'desc' }, take: EVENTS, select: { detail: true, created_at: true, id_user: true } }),
  ]);
  const people = await prisma.user.findMany({ where: { id: { in: [...new Set(events.map((e) => e.id_user).filter((x): x is string => Boolean(x)))] } }, select: { id: true, name: true } });
  const names = new Map(people.map((u) => [u.id, u.name?.trim() ?? null]));
  const status = statusFromDb(p.status);
  const computed = computeScheduleProgress(p.tasks.map((t) => ({ startDate: day(t.start_date)!, endDate: day(t.end_date)!, status: t.status, progress: t.progress, isMilestone: t.is_milestone })));
  return fitBrief({
    startDate: day(p.start_date), plannedEndDate: day(p.planned_end_date), actualEndDate: day(p.actual_end_date), status: PROJECT_STATUS_LABELS[status],
    progress: effectiveProgress({ status, progressOverride: p.progress_override, computedProgress: computed }), priority: p.priority,
    members: p.members.filter((m) => m.user.isActive).map((m) => ({ name: (m.user.name || m.user.email).trim(), role: ROLES[m.role] ?? m.role })),
    agents: p.agents.map((a) => ({ code: a.agent.code, name: a.agent.display_name })),
    memory: memory.map(({ id, kind, body, responsible, date, idMessage, conversationTitle, author, updatedBy, updatedAt }) => ({ id, kind, body, responsible, date, idMessage, conversationTitle, author, updatedBy, updatedAt })),
    threads: p.conversations.map((c) => ({
      id: c.id, title: hideSecrets(c.title ?? 'Sin título'), agent: c.agent.display_name, lastMessageAt: c.last_message_at?.toISOString() ?? null,
      messages: [...c.messages].reverse().map((m) => ({
        id: m.id, author: (m.userAuthor?.name ?? m.agentAuthor?.display_name ?? 'Sin autor').trim(), at: m.created_at.toISOString(),
        body: excerpt(m.body),
      })),
    })),
    events: events.map((e) => ({ at: e.created_at.toISOString(), detail: hideSecrets(e.detail), by: e.id_user ? (names.get(e.id_user) ?? null) : null })),
  });
}
