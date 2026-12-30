import 'server-only';
import { getAgentControlsAccess } from '../agent-controls/access';
import { prisma } from '../prisma';
import { talkSettings } from './settings';

const plain = (email: string | null | undefined) => (email ?? '').trim().toLowerCase();

/** The owner of an agent decides the approval cards. While the questions between agents are on, only an administrator changes the owner. */
export async function mayChangeOwner(code: string, owner: string | null | undefined, actor: string): Promise<boolean> {
  if (!talkSettings()) return true;
  const profile = await prisma.agentProfile.findFirst({ where: { agent: { code } }, select: { owner_email: true } });
  return plain(profile?.owner_email) === plain(owner) || Boolean((await getAgentControlsAccess(actor))?.canManage);
}
