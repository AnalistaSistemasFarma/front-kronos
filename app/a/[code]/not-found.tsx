import AgentAppNotice from '../../../components/agent-app/AgentAppNotice';

/** The same page when the agent does not exist and when the person cannot use it. */
export default function AgentAppNotFound() {
  return (
    <AgentAppNotice title='Este asistente no está disponible para usted'>
      Si lo necesita, solicite el acceso a su administrador.
    </AgentAppNotice>
  );
}
