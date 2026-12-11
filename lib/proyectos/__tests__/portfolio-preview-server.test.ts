import { beforeEach, describe, expect, it, vi } from 'vitest';

/*
 * Project preview data of GET /api/proyectos (2026-12-11): people and last activity are loaded only
 * for the ids of the person's own projects, in bulk, and rows of any other project are dropped.
 */
const db = vi.hoisted(() => ({
  chatProjectMember: { findMany: vi.fn() },
  chatConversation: { groupBy: vi.fn() },
}));
vi.mock('../../prisma', () => ({ prisma: db }));

import { MAX_PREVIEW_MEMBERS, groupProjectPeople, lastActivityOf, loadLastConversationActivity, loadProjectPeople } from '../portfolio-preview-server';

const member = (id_project: number, id_user: string, role: string, name: string | null = id_user) => ({
  id_project,
  id_user,
  role,
  user: { name, email: `${id_user}@gsslatam.com`, image: null },
});

beforeEach(() => vi.clearAllMocks());

describe('loadProjectPeople', () => {
  it('no projects: no query', async () => {
    expect((await loadProjectPeople([])).size).toBe(0);
    expect(db.chatProjectMember.findMany).not.toHaveBeenCalled();
  });

  it('one query, scoped to the given ids; other projects are dropped', async () => {
    db.chatProjectMember.findMany.mockResolvedValue([member(1, 'u-ed', 'editor'), member(1, 'u-own', 'owner'), member(99, 'u-spy', 'owner')]);
    const out = await loadProjectPeople([1, 2]);
    expect(db.chatProjectMember.findMany).toHaveBeenCalledTimes(1);
    expect(db.chatProjectMember.findMany.mock.calls[0][0].where).toEqual({ id_project: { in: [1, 2] } });
    expect(out.has(99)).toBe(false);
    const p1 = out.get(1)!;
    expect(p1.owner).toEqual({ id: 'u-own', name: 'u-own' });
    expect(p1.responsibles.map((r) => r.id)).toEqual(['u-own']);
    expect(p1.members.map((m) => m.id)).toEqual(['u-own', 'u-ed']);
  });
});

describe('groupProjectPeople', () => {
  it('caps the members carried per project and falls back to the email without a name', () => {
    const rows = Array.from({ length: MAX_PREVIEW_MEMBERS + 5 }, (_, i) => member(1, `u-${i}`, 'reader', i === 0 ? null : `P ${i}`));
    const out = groupProjectPeople(rows, [1]).get(1)!;
    expect(out.members).toHaveLength(MAX_PREVIEW_MEMBERS);
    expect(out.members[0].name).toBe('u-0@gsslatam.com');
    expect(out.owner).toBeNull();
  });
});

describe('loadLastConversationActivity', () => {
  it('no projects: no query', async () => {
    expect((await loadLastConversationActivity([])).size).toBe(0);
    expect(db.chatConversation.groupBy).not.toHaveBeenCalled();
  });

  it('one grouped query scoped to the ids; other projects and empty rows are dropped', async () => {
    const d = new Date('2026-12-11T10:00:00Z');
    db.chatConversation.groupBy.mockResolvedValue([
      { id_project: 1, _max: { last_message_at: d } },
      { id_project: 2, _max: { last_message_at: null } },
      { id_project: 99, _max: { last_message_at: d } },
    ]);
    const out = await loadLastConversationActivity([1, 2]);
    expect(db.chatConversation.groupBy.mock.calls[0][0].where).toEqual({ id_project: { in: [1, 2] } });
    expect([...out.keys()]).toEqual([1]);
  });

  it('lastActivityOf: the later of the update and the last message', () => {
    const u = new Date('2026-12-10T00:00:00Z');
    expect(lastActivityOf(u, undefined)).toBe(u.toISOString());
    expect(lastActivityOf(u, new Date('2026-12-11T00:00:00Z'))).toBe('2026-12-11T00:00:00.000Z');
    expect(lastActivityOf(u, new Date('2026-12-09T00:00:00Z'))).toBe(u.toISOString());
  });
});
