import 'server-only';
import { headers } from 'next/headers';
import { notFound, redirect } from 'next/navigation';
import { agentAppAccess } from './access';
import type { AgentImageInfo } from './image';
import { agentAppOrigin, isAgentAppHost, mainAppOrigin } from './origin';

/**
 * Agent of a page under `/a/<code>`, or null when the check failed (the page asks to try again).
 * Without a session the person signs in and comes back to `returnPath`.
 */
export async function requireAgentApp(code: string, returnPath: string): Promise<AgentImageInfo | null> {
  const access = await agentAppAccess(code);
  if (access.status === 'signed-out') redirect(`/login?callbackUrl=${encodeURIComponent(returnPath)}`);
  if (access.status === 'unavailable') notFound();
  return access.status === 'ok' ? access.agent : null;
}

export interface AgentAppSite {
  /** This request came to the second address, the one of the Android apps. */
  onAgentHost: boolean;
  /** Address of the second address, or null when the installation does not have one. */
  agentOrigin: string | null;
  /** Start of the links to the main app: empty on the main address. */
  mainBase: string;
}

export async function agentAppSite(): Promise<AgentAppSite> {
  const onAgentHost = isAgentAppHost((await headers()).get('host'));
  return { onAgentHost, agentOrigin: agentAppOrigin(), mainBase: onAgentHost ? mainAppOrigin() ?? '' : '' };
}
