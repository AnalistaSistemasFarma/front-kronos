/**
 * Acceso a la subpágina «API SAP · Qué es y estado» (2026-11-27). Entra quien tenga asignado el
 * subproceso propio (/process/api-sap/acerca) o el de «Gestión de la API SAP» (/process/api-sap),
 * en cualquier empresa. Se asigna desde Administración → Usuarios como cualquier subproceso.
 */
import 'server-only';
import { Prisma } from '../../app/generated/prisma';
import { resolveCanonicalUserEmail } from '../access-control';
import { API_SAP_MANAGE_URL } from '../api-permissions/constants';
import { prisma } from '../prisma';
import { API_SAP_INFO_URL } from './servers';

export async function canViewApiSapInfo(userEmail: string | null | undefined): Promise<boolean> {
  if (!userEmail) return false;
  try {
    const email = await resolveCanonicalUserEmail(userEmail);
    if (!email) return false;

    const urls = [API_SAP_INFO_URL, API_SAP_MANAGE_URL];
    const rows = await prisma.$queryRaw<Array<{ marker: number | null }>>`
      SELECT TOP 1 suc.id_subprocess_user_company AS marker
        FROM [subprocess_user_company] suc
        INNER JOIN [company_user] cu ON cu.id_company_user = suc.id_company_user
        INNER JOIN [subprocess] s ON s.id_subprocess = suc.id_subprocess
        INNER JOIN [user] u ON u.id = cu.id_user
       WHERE LOWER(LTRIM(RTRIM(u.email))) = LOWER(LTRIM(RTRIM(${email})))
         AND LOWER(LTRIM(RTRIM(ISNULL(s.subprocess_url, '')))) IN (${Prisma.join(urls)})
    `;
    return Boolean(rows[0]?.marker);
  } catch (error) {
    console.error('[api-sap-status] Error al validar el acceso:', error instanceof Error ? error.message : error);
    return false;
  }
}
