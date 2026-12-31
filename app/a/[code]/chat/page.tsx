import { Suspense } from 'react';
import AgentAppRetry from '../../../../components/agent-app/AgentAppRetry';
import { EsqueletoPantallaChat } from '../../../../components/chat/ChatSkeletons';
import ChatWorkspace from '../../../../components/chat/ChatWorkspace';
import { agentAppSite, requireAgentApp } from '../../../../lib/agent-app/page';
import { agentAppChatPath } from '../../../../lib/agent-app/paths';

export const dynamic = 'force-dynamic';

/** Start page of the installed app of one agent: only its chat, in the whole screen. */
export default async function AgentAppChatPage({ params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  const agent = await requireAgentApp(code, agentAppChatPath(code));
  if (!agent) return <AgentAppRetry title='No pudimos abrir el chat' />;
  const { mainBase } = await agentAppSite();
  return (
    <Suspense fallback={<EsqueletoPantallaChat />}>
      <ChatWorkspace initialAgentCode={agent.code} agentApp={{ homeHref: `${mainBase}/process/chat` }} />
    </Suspense>
  );
}
