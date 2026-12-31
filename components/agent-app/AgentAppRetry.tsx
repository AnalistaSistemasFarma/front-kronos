import { agentAppSite } from '../../lib/agent-app/page';
import AgentAppNotice from './AgentAppNotice';

/** The access check failed: nothing is known about the agent. */
export default async function AgentAppRetry({ title }: { title: string }) {
  const { mainBase } = await agentAppSite();
  return (
    <AgentAppNotice title={title} homeHref={`${mainBase}/process/chat`}>
      Intente de nuevo en un momento.
    </AgentAppNotice>
  );
}
