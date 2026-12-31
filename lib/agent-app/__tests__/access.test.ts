import { beforeEach, describe, expect, it, vi } from 'vitest';

const getServerSession = vi.hoisted(() => vi.fn());
const getChatAccess = vi.hoisted(() => vi.fn());
const navigation = vi.hoisted(() => ({
  notFound: vi.fn(() => {
    throw new Error('not-found');
  }),
  redirect: vi.fn((to: string) => {
    throw new Error(`redirect ${to}`);
  }),
}));

vi.mock('next-auth', () => ({ getServerSession }));
vi.mock('next/navigation', () => navigation);
vi.mock('../../../app/api/auth/[...nextauth]/route', () => ({ authOptions: {} }));
vi.mock('../../chat/access', () => ({ getChatAccess }));

import { resolveAgentAppAccess } from '../access';
import { requireAgentApp } from '../page';

const orus = { idAgent: 1, code: 'horus', displayName: 'Orus', avatarUrl: null, avatarVersion: 5, secretNote: 'x' };

beforeEach(() => {
  vi.clearAllMocks();
  getServerSession.mockResolvedValue({ user: { email: 'person@example.com' } });
  getChatAccess.mockResolvedValue({ canUseChat: true, agents: [orus], retiredAgents: [{ ...orus, code: 'old' }] });
});

describe('who can open the app of an agent', () => {
  it('gives only the image data of an agent the person can chat with', async () => {
    expect(await resolveAgentAppAccess('horus')).toEqual({
      status: 'ok',
      agent: { idAgent: 1, code: 'horus', displayName: 'Orus', avatarUrl: null, avatarVersion: 5 },
    });
    expect(getChatAccess).toHaveBeenCalledWith('person@example.com');
  });

  it('answers the same for unknown, retired, not allowed and malformed codes', async () => {
    for (const code of ['nobody', 'old', '../horus', 'HORUS']) {
      expect(await resolveAgentAppAccess(code)).toEqual({ status: 'unavailable' });
    }
    getChatAccess.mockResolvedValue({ canUseChat: false, agents: [orus] });
    expect(await resolveAgentAppAccess('horus')).toEqual({ status: 'unavailable' });
  });

  it('does not look for the agent without a session', async () => {
    getServerSession.mockResolvedValue(null);
    expect(await resolveAgentAppAccess('horus')).toEqual({ status: 'signed-out' });
    expect(getChatAccess).not.toHaveBeenCalled();
  });

  it('stays closed when the check fails', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    getChatAccess.mockRejectedValue(new Error('db down'));
    expect(await resolveAgentAppAccess('horus')).toEqual({ status: 'error' });
    expect(await requireAgentApp('horus', '/a/horus/chat')).toBeNull();
    log.mockRestore();
  });

  it('comes back to the same page after sign in', async () => {
    getServerSession.mockResolvedValue(null);
    await expect(requireAgentApp('horus', '/a/horus/chat')).rejects.toThrow('redirect /login?callbackUrl=%2Fa%2Fhorus%2Fchat');
  });

  it('is a 404 when it is not available', async () => {
    await expect(requireAgentApp('nobody', '/a/nobody/chat')).rejects.toThrow('not-found');
  });
});
