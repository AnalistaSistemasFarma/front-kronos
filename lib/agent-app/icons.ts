import 'server-only';
import { esEntornoPruebas } from '../entorno';
import { renderAgentIcon } from './icon-render';
import { signIconToken, type IconVariant } from './icon-token';
import { currentSource, loadAgentImage, type AgentImageInfo } from './image';

const MAX_CACHED_ICONS = 64;
const cache = new Map<string, Promise<Buffer>>();

/** Rendered icon of the current image. Keeps the last ones: a phone asks for several sizes in a row. */
export function agentIconPng(agent: AgentImageInfo, variant: IconVariant): Promise<Buffer> {
  const testing = esEntornoPruebas();
  const key = [agent.idAgent, currentSource(agent).version, variant, testing].join(':');
  const cached = cache.get(key);
  if (cached) {
    cache.delete(key);
    cache.set(key, cached);
    return cached;
  }
  const icon = loadAgentImage(agent).then((image) =>
    renderAgentIcon({ code: agent.code, displayName: agent.displayName, image, variant, testing })
  );
  cache.set(key, icon);
  icon.catch(() => cache.delete(key));
  if (cache.size > MAX_CACHED_ICONS) cache.delete(cache.keys().next().value as string);
  return icon;
}

/**
 * Address of the icon: a signed link, or the initials inside the page itself when the server cannot sign.
 */
export async function agentIconSrc(agent: AgentImageInfo, variant: IconVariant, now: number = Date.now()): Promise<string> {
  const token = signIconToken({ idAgent: agent.idAgent, version: currentSource(agent).version, variant }, now);
  if (token) return `/api/agent-app/icon/${token}`;
  const png = await renderAgentIcon({
    code: agent.code,
    displayName: agent.displayName,
    image: null,
    variant,
    testing: esEntornoPruebas(),
  });
  return `data:image/png;base64,${png.toString('base64')}`;
}
