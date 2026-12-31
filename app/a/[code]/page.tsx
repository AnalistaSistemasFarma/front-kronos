import { notFound, redirect } from 'next/navigation';
import { agentAppInstallPath, isAgentAppCode } from '../../../lib/agent-app/paths';

/** Short address to share: /a/<code>. */
export default async function AgentAppEntry({ params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  if (!isAgentAppCode(code)) notFound();
  redirect(agentAppInstallPath(code));
}
