import { beforeEach, describe, expect, it, vi } from 'vitest';

const access = vi.hoisted(() => vi.fn());
const personal = vi.hoisted(() => vi.fn());
vi.mock('next-auth', () => ({ getServerSession: async () => ({ user: { email: 'a@example.com' } }) }));
vi.mock('../../auth/[...nextauth]/route', () => ({ authOptions: {} }));
vi.mock('../../../../lib/chat/access', () => ({ getChatAccess: access }));
vi.mock('../../../../lib/access-control', () => ({ checkAdminPrivileges: async () => false }));
vi.mock('../../../../lib/prisma', () => ({ prisma: { user: { findUnique: async () => null } } }));
vi.mock('../../../../lib/agent-controls/access', () => ({ getAgentControlsAccess: async () => null }));
vi.mock('../../../../lib/chat/people', () => ({ canStartPeopleChats: async () => false }));
vi.mock('../../../../lib/chat/personal-agents', () => ({ readPersonalAgentIds: personal }));

import { GET } from './route';

describe('GET /api/chat/access: personal assistant', () => {
  beforeEach(() => personal.mockReset().mockResolvedValue(new Set([2, 99])));

  it('asks only for the assistants the person can use: an inactive or hidden one never comes back', async () => {
    access.mockResolvedValue({ canUseChat: true, companies: [], agents: [{ idAgent: 1 }, { idAgent: 2 }] });
    const body = await (await GET()).json();
    expect(personal).toHaveBeenCalledWith('a@example.com', [1, 2]);
    expect(body.agents).toEqual([{ idAgent: 1, personal: false }, { idAgent: 2, personal: true }]);
  });

  it('without the chat permission it does not ask', async () => {
    access.mockResolvedValue({ canUseChat: false, companies: [], agents: [{ idAgent: 2 }] });
    const body = await (await GET()).json();
    expect(personal).not.toHaveBeenCalled();
    expect(body.agents[0].personal).toBe(false);
  });

  it('says that Android can install an agent only when the second address is configured', async () => {
    access.mockResolvedValue({ canUseChat: true, companies: [], agents: [] });
    vi.stubEnv('NEXTAUTH_URL', 'https://main.example');
    vi.stubEnv('AGENT_APP_BASE_URL', '');
    expect((await (await GET()).json()).androidAgentApps).toBe(false);
    vi.stubEnv('AGENT_APP_BASE_URL', 'https://apps.main.example');
    expect((await (await GET()).json()).androidAgentApps).toBe(true);
    vi.unstubAllEnvs();
  });
});
