'use client';

import { useEffect, useState } from 'react';
import { agentAppMenuHref } from '../../lib/agent-app/paths';
import { agentAppPlatform, type AgentAppPlatform } from '../../lib/agent-app/platform';
import type { ChatAgentDto } from '../../lib/chat/client';
import AgentAvatar from '../chat/AgentAvatar';
import css from './agentApp.module.css';

/** «Instalar app de <agent>» in the tools of its chat. Only on a phone that can install it: Android needs its own address (`android`). */
export default function InstallAgentAppRow({ agent, android }: { agent: ChatAgentDto; android: boolean }) {
  const [platform, setPlatform] = useState<AgentAppPlatform>('desktop');
  useEffect(() => {
    setPlatform(agentAppPlatform(navigator.userAgent, navigator.maxTouchPoints));
  }, []);
  const available = platform === 'ios' || (platform === 'android' && android);
  if (!available || agent.retired) return null;
  return (
    // Full page load: the browser must read the name and the icon of the agent, not those of the main app.
    <a className={css.menuRow} href={agentAppMenuHref(agent.code)} data-testid='install-agent-app'>
      <AgentAvatar
        code={agent.code}
        displayName={agent.displayName}
        avatarUrl={agent.avatarUrl}
        avatarVersion={agent.avatarVersion}
        size={32}
        showStatus={false}
        withTooltip={false}
      />
      Instalar app de {agent.displayName}
    </a>
  );
}
