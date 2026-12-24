import 'server-only';
import { checkAdminPrivileges } from '../access-control';
import { prisma } from '../prisma';

/** Assignable permission of the page. It only allows to look: changes are for administrators. */
export const AGENT_CONTROLS_URL = '/process/chat/controls';

/** `companyIds` is null for an administrator, who sees every agent. */
export interface AgentControlsAccess {
  canManage: boolean;
  companyIds: number[] | null;
}

export async function getAgentControlsAccess(userEmail: string): Promise<AgentControlsAccess | null> {
  const email = userEmail.trim();
  if (!email) return null;
  if (await checkAdminPrivileges(email)) return { canManage: true, companyIds: null };
  const rows = await prisma.subprocessUserCompany.findMany({
    where: { companyUser: { user: { email } }, subprocess: { subprocess_url: AGENT_CONTROLS_URL } },
    select: { companyUser: { select: { id_company: true } } },
  });
  return rows.length ? { canManage: false, companyIds: [...new Set(rows.map((r) => r.companyUser.id_company))] } : null;
}
