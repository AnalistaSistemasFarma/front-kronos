import { Suspense } from 'react';
import AgentAppNotice from '../../../../components/agent-app/AgentAppNotice';
import { EsqueletoPantallaChat } from '../../../../components/chat/ChatSkeletons';
import ChatWorkspace from '../../../../components/chat/ChatWorkspace';
import { requireAgentApp } from '../../../../lib/agent-app/page';
import { agentAppChatPath } from '../../../../lib/agent-app/paths';

export const dynamic = 'force-dynamic';

/** Start page of the installed app of one agent: only its chat, in the whole screen. */
export default async function AgentAppChatPage({ params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  const agent = await requireAgentApp(code, agentAppChatPath(code));
  if (!agent) return <AgentAppNotice title='No pudimos abrir el chat'>Intente de nuevo en un momento.</AgentAppNotice>;
  return (
    <Suspense fallback={<EsqueletoPantallaChat />}>
      <ChatWorkspace initialAgentCode={agent.code} agentApp={{ homeHref: '/process/chat' }} />
    </Suspense>
  );
}
