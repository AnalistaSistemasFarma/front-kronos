import 'server-only';
import { notFound, redirect } from 'next/navigation';
import { agentAppAccess } from './access';
import type { AgentImageInfo } from './image';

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
