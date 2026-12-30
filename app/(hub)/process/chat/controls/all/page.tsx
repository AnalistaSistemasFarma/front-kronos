import AccessView from '../../../../../../components/chat/access/AccessView';
import { talkSettings } from '../../../../../../lib/agent-talks/settings';

// The link to the questions between agents depends on a setting that is read on every request.
export const dynamic = 'force-dynamic';

/** Permissions of every agent. The server checks the administrator role on every request (app/api/chat/controls/all). */
export default function AgentAccessPage() {
  return <AccessView talks={talkSettings() !== null} />;
}
