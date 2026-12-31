import AgentAppNotice from '../../../components/agent-app/AgentAppNotice';
import { agentAppSite } from '../../../lib/agent-app/page';

/** The same page when the agent does not exist and when the person cannot use it. */
export default async function AgentAppNotFound() {
  const { mainBase } = await agentAppSite();
  return (
    <AgentAppNotice title='Este asistente no está disponible para usted' homeHref={`${mainBase}/process/chat`}>
      Si lo necesita, solicite el acceso a su administrador.
    </AgentAppNotice>
  );
}
