import 'server-only';
import { checkAdminPrivileges } from '../access-control';
import { prisma } from '../prisma';

/** Assignable permission of the page. It only allows to look, and only at the agents of the companies where it was given. */
export const AGENT_CONTROLS_URL = '/process/chat/controls';
/** Assignable permission to change the controls. It also needs the administrator role; that role alone gives nothing here. */
export const AGENT_CONTROLS_MANAGE_URL = '/process/chat/controls/all';

/** `companyIds` is null for a person who manages the controls and sees every agent. */
export interface AgentControlsAccess {
  canManage: boolean;
  companyIds: number[] | null;
}

export async function getAgentControlsAccess(userEmail: string): Promise<AgentControlsAccess | null> {
  const email = userEmail.trim();
  if (!email) return null;
  const rows = await prisma.subprocessUserCompany.findMany({
    where: { companyUser: { user: { email, isActive: true } }, subprocess: { subprocess_url: { in: [AGENT_CONTROLS_URL, AGENT_CONTROLS_MANAGE_URL] } } },
    select: { companyUser: { select: { id_company: true } }, subprocess: { select: { subprocess_url: true } } },
  });
  const manages = rows.some((r) => r.subprocess.subprocess_url === AGENT_CONTROLS_MANAGE_URL);
  if (manages && (await checkAdminPrivileges(email))) return { canManage: true, companyIds: null };
  const companyIds = [...new Set(rows.filter((r) => r.subprocess.subprocess_url === AGENT_CONTROLS_URL).map((r) => r.companyUser.id_company))];
  return companyIds.length ? { canManage: false, companyIds } : null;
}
