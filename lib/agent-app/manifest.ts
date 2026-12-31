import type { MetadataRoute } from 'next';
import { agentAppChatPath, agentAppId, agentAppScope } from './paths';

/** «TEST» after the name on the testing server, like the main app there. */
export function agentAppName(displayName: string, testing: boolean): string {
  return testing ? `${displayName} TEST` : displayName;
}

/**
 * Manifest of the app of ONE agent. No share target and no notifications: those stay in the main app
 * (app/manifest.ts), which this file does not touch.
 */
export function agentAppManifest(
  agent: { code: string; displayName: string },
  icons: { any192: string; any512: string; maskable512: string },
  testing: boolean
): MetadataRoute.Manifest {
  const name = agentAppName(agent.displayName, testing);
  return {
    id: agentAppId(agent.code),
    name,
    short_name: name,
    description: `Chat con ${agent.displayName}`,
    lang: 'es',
    start_url: agentAppChatPath(agent.code),
    scope: agentAppScope(agent.code),
    display: 'standalone',
    orientation: 'portrait-primary',
    background_color: '#ffffff',
    theme_color: '#ffffff',
    icons: [
      { src: icons.any192, sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: icons.any512, sizes: '512x512', type: 'image/png', purpose: 'any' },
      { src: icons.maskable512, sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
  };
}
