import 'server-only';
import { cache } from 'react';
import { getServerSession } from 'next-auth';
import { authOptions } from '../../app/api/auth/[...nextauth]/route';
import { getChatAccess } from '../chat/access';
import type { AgentImageInfo } from './image';
import { isAgentAppCode } from './paths';

export type AgentAppAccess =
  | { status: 'ok'; agent: AgentImageInfo }
  | { status: 'signed-out' }
  /** The agent does not exist, is retired or is not for this person: the three cases are the same. */
  | { status: 'unavailable' }
  | { status: 'error' };

/** The agent of `/a/<code>`, only when the person of the session can chat with it. */
export async function resolveAgentAppAccess(code: string): Promise<AgentAppAccess> {
  try {
    const session = await getServerSession(authOptions);
    const email = session?.user?.email;
    if (!email) return { status: 'signed-out' };
    if (!isAgentAppCode(code)) return { status: 'unavailable' };
    const access = await getChatAccess(email);
    const agent = access.canUseChat ? access.agents.find((a) => a.code === code) : undefined;
    if (!agent) return { status: 'unavailable' };
    const { idAgent, displayName, avatarUrl, avatarVersion } = agent;
    return { status: 'ok', agent: { idAgent, code: agent.code, displayName, avatarUrl, avatarVersion } };
  } catch (error) {
    console.error('[agent-app] access', error);
    return { status: 'error' };
  }
}

/** One check per request: the page and its metadata ask for the same agent. */
export const agentAppAccess = cache(resolveAgentAppAccess);
