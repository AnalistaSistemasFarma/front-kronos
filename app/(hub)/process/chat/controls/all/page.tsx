import AccessView from '../../../../../../components/chat/access/AccessView';

/** Permissions of every agent. The server checks the permission on every request (app/api/chat/controls/all). */
export default function AgentAccessPage() {
  return <AccessView />;
}
