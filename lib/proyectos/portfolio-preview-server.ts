/**
 * Project preview data for the portfolio list (2026-12-11): the people of each project (owner first,
 * responsibles, members with avatars) and the last conversation activity. Loaded IN BULK for the
 * projects that GET /api/proyectos already returns (two queries for the whole list, no N+1).
 *
 * SECURITY: only the ids passed in are queried, and the caller passes the ids of the projects the
 * person is a member of (lib/chat/projects.ts listProjectsForUser). Rows of any other project are
 * dropped, so nothing outside the person's own projects can reach the preview.
 */
import { prisma } from '../prisma';
import { PROJECT_RESPONSIBLE_ROLES } from './schedule-rules';
import type { PersonaAvatarDto, PersonaDto } from './tipos';

/** Members carried per project in the list (the preview shows a few and "+N"; memberCount has the total). */
export const MAX_PREVIEW_MEMBERS = 12;

export interface ProjectPeople {
  owner: PersonaDto | null;
  responsibles: PersonaAvatarDto[];
  members: PersonaAvatarDto[];
}

export interface MemberRow {
  id_project: number;
  id_user: string;
  role: string;
  user: { name: string | null; email: string; image: string | null };
}

/** Groups member rows by project: owner first, then by join order; only the allowed projects. */
export function groupProjectPeople(rows: readonly MemberRow[], allowedIds: readonly number[]): Map<number, ProjectPeople> {
  const allowed = new Set(allowedIds);
  const out = new Map<number, ProjectPeople>();
  for (const r of rows) {
    if (!allowed.has(r.id_project)) continue;
    const person: PersonaAvatarDto = { id: r.id_user, name: r.user.name?.trim() || r.user.email, avatarUrl: r.user.image ?? null };
    const entry = out.get(r.id_project) ?? { owner: null, responsibles: [], members: [] };
    const isOwner = r.role === 'owner';
    if (isOwner) entry.owner = { id: person.id, name: person.name };
    if (PROJECT_RESPONSIBLE_ROLES.includes(r.role)) {
      if (isOwner) entry.responsibles.unshift(person);
      else entry.responsibles.push(person);
    }
    if (isOwner) entry.members.unshift(person);
    else entry.members.push(person);
    out.set(r.id_project, entry);
  }
  for (const e of out.values()) e.members = e.members.slice(0, MAX_PREVIEW_MEMBERS);
  return out;
}

/** People of the given projects (one query). */
export async function loadProjectPeople(ids: readonly number[]): Promise<Map<number, ProjectPeople>> {
  if (ids.length === 0) return new Map();
  const rows = await prisma.chatProjectMember.findMany({
    where: { id_project: { in: [...ids] } },
    select: { id_project: true, id_user: true, role: true, user: { select: { name: true, email: true, image: true } } },
    orderBy: [{ id_project: 'asc' }, { added_at: 'asc' }],
  });
  return groupProjectPeople(rows, ids);
}

/** Last message of any conversation of the given projects (one grouped query). */
export async function loadLastConversationActivity(ids: readonly number[]): Promise<Map<number, Date>> {
  const out = new Map<number, Date>();
  if (ids.length === 0) return out;
  const allowed = new Set(ids);
  const rows = await prisma.chatConversation.groupBy({
    by: ['id_project'],
    where: { id_project: { in: [...ids] } },
    _max: { last_message_at: true },
  });
  for (const r of rows) {
    const last = r._max.last_message_at;
    if (r.id_project !== null && allowed.has(r.id_project) && last) out.set(r.id_project, last);
  }
  return out;
}

/** Last activity of a project: the later of its own update and its last conversation message. */
export function lastActivityOf(updatedAt: Date, lastMessageAt: Date | undefined): string {
  return (lastMessageAt && lastMessageAt > updatedAt ? lastMessageAt : updatedAt).toISOString();
}
