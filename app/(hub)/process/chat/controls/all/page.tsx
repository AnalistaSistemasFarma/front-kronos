import AccessView from '../../../../../../components/chat/access/AccessView';

/** Permissions of every agent. The server checks the administrator role on every request (app/api/chat/access). */
export default function AgentAccessPage() {
  return <AccessView />;
}
