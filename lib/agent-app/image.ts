import 'server-only';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { composeAgentAvatarSvg, parseAgentAvatarConfig } from '../avatar/agente';
import { readAvatarConfig } from '../avatar/store';
import { notionAvatarVersion } from '../avatar/urls';
import { prisma } from '../prisma';

/** What decides the current image of an agent; the same fields as agentAvatarSrc (lib/chat/client.ts). */
export interface AgentImageInfo {
  idAgent: number;
  code: string;
  displayName: string;
  avatarUrl: string | null;
  avatarVersion: number | null;
}

export type AgentImage = { kind: 'photo' | 'drawing'; bytes: Buffer };

const PUBLIC_IMAGE = /^\/agents\/[\w-]{1,80}\.(jpg|jpeg|png|webp)$/;

/** File of public/agents. Any other address (another site, another folder) is never read. */
function publicImageName(avatarUrl: string | null): string | null {
  const [address] = (avatarUrl ?? '').split('?');
  return PUBLIC_IMAGE.test(address) ? path.basename(address) : null;
}

type Source = 'drawing' | 'photo' | 'file' | 'initials';

/** Same order as agentAvatarSrc: the newest of drawing and photo, then the file, then the initials. */
export function currentSource(agent: AgentImageInfo): { source: Source; version: string } {
  const drawing = notionAvatarVersion(agent.avatarUrl);
  if (drawing !== null && (!agent.avatarVersion || drawing >= agent.avatarVersion)) {
    return { source: 'drawing', version: `n${drawing}` };
  }
  if (agent.avatarVersion) return { source: 'photo', version: `p${agent.avatarVersion}` };
  const short = (text: string) => createHash('sha256').update(text).digest('base64url').slice(0, 12);
  if (publicImageName(agent.avatarUrl)) return { source: 'file', version: `u${short(agent.avatarUrl as string)}` };
  return { source: 'initials', version: `i${short(`${agent.code}\n${agent.displayName}`)}` };
}

/** Active agent of an icon link, or null. */
export async function findIconAgent(idAgent: number): Promise<AgentImageInfo | null> {
  const row = await prisma.agent.findUnique({
    where: { id_agent: idAgent },
    select: { id_agent: true, code: true, display_name: true, avatar_url: true, avatar_updated_at: true, is_active: true },
  });
  if (!row || row.is_active === false) return null;
  return {
    idAgent: row.id_agent,
    code: row.code,
    displayName: row.display_name,
    avatarUrl: row.avatar_url,
    avatarVersion: row.avatar_updated_at ? row.avatar_updated_at.getTime() : null,
  };
}

/** The current image, or null when the icon must use the initials. */
export async function loadAgentImage(agent: AgentImageInfo): Promise<AgentImage | null> {
  const { source } = currentSource(agent);
  if (source === 'drawing') {
    const row = await readAvatarConfig('agent', String(agent.idAgent));
    const config = row ? parseAgentAvatarConfig(row.configJson) : null;
    return config ? { kind: 'drawing', bytes: Buffer.from(composeAgentAvatarSvg(config, { title: agent.displayName }), 'utf8') } : null;
  }
  if (source === 'photo') {
    const row = await prisma.agent.findUnique({ where: { id_agent: agent.idAgent }, select: { avatar_blob: true } });
    return row?.avatar_blob ? { kind: 'photo', bytes: Buffer.from(row.avatar_blob) } : null;
  }
  const file = source === 'file' ? publicImageName(agent.avatarUrl) : null;
  if (!file) return null;
  try {
    // eslint-disable-next-line security/detect-non-literal-fs-filename -- the name passed PUBLIC_IMAGE: no folders.
    return { kind: 'photo', bytes: await readFile(path.join(process.cwd(), 'public', 'agents', file)) };
  } catch {
    return null;
  }
}
