import { beforeEach, describe, expect, it, vi } from 'vitest';

/*
 * The agent catalog is cached 30 s per process and the app runs in more than one: the profile image is
 * read fresh, so a change made in another process is visible in the next read.
 */
const db = vi.hoisted(() => ({
  user: { findUnique: vi.fn() },
  agent: { findMany: vi.fn() },
  subprocessUserCompany: { findMany: vi.fn() },
  chatAgentStatus: { findMany: vi.fn() },
}));

vi.mock('server-only', () => ({}));
vi.mock('../../prisma', () => ({ prisma: db }));
vi.mock('../people', () => ({}));
vi.mock('../groups', () => ({}));
vi.mock('../projects', () => ({}));

import { getChatAccess, invalidateChatAccessCache } from '../access';

const EMAIL = 'ana@example.com';
const company = { id_company: 8, company: 'GSS' };
const row = {
  id_agent: 1, code: 'a1', display_name: 'Agent 1', handle: null, avatar_url: '/old.png', avatar_updated_at: null as Date | null, description: null,
  sort_order: 1, is_active: true, id_subprocess: 101, companies: [{ id_company: 8, is_primary: true, company }],
};
const grant = (id: number, url: string) => ({ id_subprocess: id, subprocess: { subprocess_url: url }, companyUser: { company } });
let current = { ...row };
let failFresh = false;

beforeEach(() => {
  vi.clearAllMocks();
  invalidateChatAccessCache();
  current = { ...row };
  failFresh = false;
  db.user.findUnique.mockResolvedValue({ id: 'u1', email: EMAIL, isActive: true });
  db.subprocessUserCompany.findMany.mockResolvedValue([grant(1, '/process/chat'), grant(101, '/x')]);
  db.chatAgentStatus.findMany.mockResolvedValue([]);
  db.agent.findMany.mockImplementation(async ({ where }: { where?: { id_agent?: unknown } } = {}) => {
    if (where?.id_agent && failFresh) throw new Error('down');
    return [{ ...current }];
  });
});

describe('profile image of the agents', () => {
  it('shows a change made by another process while the catalog is still cached', async () => {
    expect((await getChatAccess(EMAIL)).agents[0]).toMatchObject({ avatarUrl: '/old.png', avatarVersion: null });
    const when = new Date('2026-12-30T12:00:00Z');
    current = { ...row, avatar_url: '/new.png', avatar_updated_at: when };
    expect((await getChatAccess(EMAIL)).agents[0]).toMatchObject({ avatarUrl: '/new.png', avatarVersion: when.getTime() });
  });

  it('keeps the cached image when the fresh read fails', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    failFresh = true;
    expect((await getChatAccess(EMAIL)).agents[0].avatarUrl).toBe('/old.png');
  });
});
