import type { Metadata } from 'next';
import { agentAppAccess } from '../../../lib/agent-app/access';
import { agentIconSrc } from '../../../lib/agent-app/icons';
import { agentAppName } from '../../../lib/agent-app/manifest';
import { agentAppManifestPath } from '../../../lib/agent-app/paths';
import { esEntornoPruebas } from '../../../lib/entorno';

interface Props {
  children: React.ReactNode;
  params: Promise<{ code: string }>;
}

/**
 * Name and icon of the agent instead of the ones of the main app. When the person cannot open the agent
 * nothing here says its name.
 */
export async function generateMetadata({ params }: Omit<Props, 'children'>): Promise<Metadata> {
  const access = await agentAppAccess((await params).code);
  const robots = { index: false, follow: false };
  if (access.status !== 'ok') return { title: 'Asistente no disponible', manifest: null, robots };

  const name = agentAppName(access.agent.displayName, esEntornoPruebas());
  const [icon, appleIcon] = await Promise.all([agentIconSrc(access.agent, '192'), agentIconSrc(access.agent, '180')]);
  return {
    title: name,
    description: `Chat con ${access.agent.displayName}`,
    // The layout below writes the link: this one cannot ask the browser to send the session.
    manifest: null,
    appleWebApp: { capable: true, title: name, statusBarStyle: 'default' },
    other: { 'apple-mobile-web-app-capable': 'yes' },
    icons: { icon, apple: { url: appleIcon, sizes: '180x180', type: 'image/png' } },
    robots,
  };
}

export default async function AgentAppLayout({ children, params }: Props) {
  const access = await agentAppAccess((await params).code);
  return (
    <>
      {access.status === 'ok' && (
        <link rel='manifest' href={agentAppManifestPath(access.agent.code)} crossOrigin='use-credentials' />
      )}
      {children}
    </>
  );
}
