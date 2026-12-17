import { prisma } from '../prisma';

/**
 * Permisos del modulo de Ventas por empresa (mismo mecanismo que Compras):
 * filas subprocess_user_company atadas a los subprocesos /process/sales*.
 *   /process/sales         -> ver ofertas
 *   /process/sales/manage  -> crear y enviar ofertas
 * Credenciales SAP solo del lado del servidor.
 */
export const SALES_READ_URL = '/process/sales';
export const SALES_WRITE_URL = '/process/sales/manage';
export const SALES_ADMIN_URL = '/process/sales/automatizacion';

export interface SalesCompanyAccess {
  idCompany: number;
  companyName: string;
  canRead: boolean;
  canWrite: boolean;
  endpoint: { baseUrl: string; username: string; password: string; companyDB: string } | null;
}

/** SAPSEND «Ordenes de Venta» board (subprocess of the Ventas menu): read-only access to the sales orders. */
export const SALES_ORDERS_URL = '/process/sells/salesorders';

export async function getSalesAccess(userEmail: string): Promise<SalesCompanyAccess[]> {
  return accessFor(userEmail, [SALES_READ_URL, SALES_WRITE_URL]);
}

/**
 * Companies where the user may see the sales orders board: «Ordenes de Venta» or any sales offers permission.
 * Only for the orders board (it never grants access to offers).
 */
export async function getSalesOrdersAccess(userEmail: string): Promise<SalesCompanyAccess[]> {
  return accessFor(userEmail, [SALES_READ_URL, SALES_WRITE_URL, SALES_ORDERS_URL]);
}

/** SAPSEND «Ofertas de Ventas» board (subprocess of the Ventas menu): read-only list of the sales offers. */
export const SALES_OFFERS_URL = '/process/sells/salesoffers';

/** Companies where the user may see the offers board: «Ofertas de Ventas» or any sales offers permission. */
export async function getSalesOffersBoardAccess(userEmail: string): Promise<SalesCompanyAccess[]> {
  return accessFor(userEmail, [SALES_READ_URL, SALES_WRITE_URL, SALES_OFFERS_URL]);
}

/** SAPSEND «Logs Proceso Ventas» board (subprocess of the Ventas menu): read-only trace of the sales offers. */
export const SALES_LOGS_URL = '/process/sells/logsells';

/** Companies where the user may see the offers log board: «Logs Proceso Ventas» or any sales offers permission. */
export async function getSalesLogsAccess(userEmail: string): Promise<SalesCompanyAccess[]> {
  return accessFor(userEmail, [SALES_READ_URL, SALES_WRITE_URL, SALES_LOGS_URL]);
}

async function accessFor(userEmail: string, urls: string[]): Promise<SalesCompanyAccess[]> {
  const rows = await prisma.subprocessUserCompany.findMany({
    where: {
      companyUser: { user: { email: userEmail } },
      subprocess: { subprocess_url: { in: urls } },
    },
    include: { subprocess: true, companyUser: { include: { company: { include: { sap_endpoints: true } } } } },
  });
  const byCompany = new Map<number, SalesCompanyAccess>();
  for (const row of rows) {
    const company = row.companyUser.company;
    let entry = byCompany.get(company.id_company);
    if (!entry) {
      const ep = company.sap_endpoints.find((e: { is_active: boolean | null }) => e.is_active) ?? company.sap_endpoints[0] ?? null;
      entry = {
        idCompany: company.id_company,
        companyName: company.company,
        canRead: false,
        canWrite: false,
        endpoint: ep ? { baseUrl: ep.base_url, username: ep.username ?? '', password: ep.password ?? '', companyDB: ep.client ?? '' } : null,
      };
      byCompany.set(company.id_company, entry);
    }
    entry.canRead = true;
    if (row.subprocess.subprocess_url === SALES_WRITE_URL) entry.canWrite = true;
  }
  return [...byCompany.values()];
}

export const isReady = (a: SalesCompanyAccess) => Boolean(a.endpoint?.baseUrl && a.endpoint.companyDB);

/** Acceso de UNA empresa (con credenciales, solo servidor) o null si no aplica. */
export async function salesEndpointForUser(userEmail: string, companyId: number, mode: 'read' | 'write' = 'read') {
  const a = (await getSalesAccess(userEmail)).find((x) => x.idCompany === companyId);
  if (!a || (mode === 'read' ? !a.canRead : !a.canWrite) || !isReady(a)) return null;
  return a;
}

/** Empresas donde el usuario administra la automatización de Ventas (/process/sales/automatizacion). */
export async function salesAdminCompanies(userEmail: string): Promise<{ idCompany: number; companyName: string }[]> {
  const rows = await prisma.subprocessUserCompany.findMany({
    where: { companyUser: { user: { email: userEmail } }, subprocess: { subprocess_url: SALES_ADMIN_URL } },
    include: { companyUser: { include: { company: true } } },
  });
  const seen = new Map<number, string>();
  for (const r of rows) seen.set(r.companyUser.company.id_company, r.companyUser.company.company);
  return [...seen.entries()].map(([idCompany, companyName]) => ({ idCompany, companyName }));
}

/** Sales service codes configuration (client/site codes view and discount table), per company. */
export const SALES_SERVICE_CODING_URL = '/process/sales/service-coding';

/** Companies where the user manages the service codes configuration (with the SAP endpoint, server only). */
export async function salesServiceCodingAccess(userEmail: string): Promise<SalesCompanyAccess[]> {
  return accessFor(userEmail, [SALES_SERVICE_CODING_URL]);
}
