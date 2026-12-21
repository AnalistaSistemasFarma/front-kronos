import { prisma } from '../../../../lib/prisma';
import { canViewCompanyAudit, isPlatformAdminRole } from '../../../../lib/sgc/auditTrail';
import type { SgcRequestContext } from '../_lib/context';

/** COD-11: SGC Quality of the company, or a platform admin with SGC access to it. */
export async function canSeeCompanyAudit(ctx: SgcRequestContext, idCompany: number): Promise<boolean> {
  if (canViewCompanyAudit(ctx.access, idCompany, false)) return true;
  const user = await prisma.user.findFirst({ where: { email: { equals: ctx.email } }, select: { role: true } });
  return canViewCompanyAudit(ctx.access, idCompany, isPlatformAdminRole(user?.role));
}

export const AUDIT_TRAIL_FORBIDDEN = 'El registro de auditoría de la empresa es de Aseguramiento de Calidad o de un administrador de la plataforma.';
