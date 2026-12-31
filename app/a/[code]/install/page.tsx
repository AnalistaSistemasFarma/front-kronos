import { headers } from 'next/headers';
import AgentAppRetry from '../../../../components/agent-app/AgentAppRetry';
import InstallAgentApp from '../../../../components/agent-app/InstallAgentApp';
import { agentIconSrc } from '../../../../lib/agent-app/icons';
import { agentAppName } from '../../../../lib/agent-app/manifest';
import { agentAppSite, requireAgentApp } from '../../../../lib/agent-app/page';
import { agentAppInstallPath, mainAppChatPath } from '../../../../lib/agent-app/paths';
import { INSTALL_PROMPT_SCRIPT } from '../../../../lib/agent-app/install-prompt';
import { agentAppPlatform } from '../../../../lib/agent-app/platform';
import { esEntornoPruebas } from '../../../../lib/entorno';

export const dynamic = 'force-dynamic';

export default async function AgentAppInstallPage({ params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  const agent = await requireAgentApp(code, agentAppInstallPath(code));
  if (!agent) return <AgentAppRetry title='No pudimos abrir esta página' />;
  const { onAgentHost, agentOrigin, mainBase } = await agentAppSite();
  return (
    <>
      {onAgentHost && <script dangerouslySetInnerHTML={{ __html: INSTALL_PROMPT_SCRIPT }} />}
      <InstallAgentApp
        code={agent.code}
        displayName={agent.displayName}
        appName={agentAppName(agent.displayName, esEntornoPruebas())}
        iconSrc={await agentIconSrc(agent, '180')}
        initialPlatform={agentAppPlatform((await headers()).get('user-agent') ?? '')}
        onAgentHost={onAgentHost}
        androidUrl={agentOrigin && `${agentOrigin}${agentAppInstallPath(agent.code)}`}
        closeHref={`${mainBase}${mainAppChatPath(agent.code)}`}
      />
    </>
  );
}
