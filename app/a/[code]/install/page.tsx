import { headers } from 'next/headers';
import AgentAppNotice from '../../../../components/agent-app/AgentAppNotice';
import InstallAgentApp from '../../../../components/agent-app/InstallAgentApp';
import { agentIconSrc } from '../../../../lib/agent-app/icons';
import { agentAppName } from '../../../../lib/agent-app/manifest';
import { requireAgentApp } from '../../../../lib/agent-app/page';
import { agentAppInstallPath } from '../../../../lib/agent-app/paths';
import { agentAppPlatform } from '../../../../lib/agent-app/platform';
import { esEntornoPruebas } from '../../../../lib/entorno';

export const dynamic = 'force-dynamic';

export default async function AgentAppInstallPage({ params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  const agent = await requireAgentApp(code, agentAppInstallPath(code));
  if (!agent) return <AgentAppNotice title='No pudimos abrir esta página'>Intente de nuevo en un momento.</AgentAppNotice>;
  return (
    <InstallAgentApp
      code={agent.code}
      displayName={agent.displayName}
      appName={agentAppName(agent.displayName, esEntornoPruebas())}
      iconSrc={await agentIconSrc(agent, '180')}
      initialPlatform={agentAppPlatform((await headers()).get('user-agent') ?? '')}
    />
  );
}
