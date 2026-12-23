import 'server-only';
import { prisma } from '../prisma';
import { sapLogin, type SapSession } from '../sap/serviceLayer';

export const INVOICES_URL = '/process/invoices';

export interface CompanySapEndpoint {
  baseUrl: string;
  username: string;
  password: string;
  companyDB: string;
}

export interface InvoicesCompanyAccess {
  idCompany: number;
  companyName: string;
  endpoint: CompanySapEndpoint | null;
}

export async function getInvoicesAccess(userEmail: string): Promise<InvoicesCompanyAccess[]> {
  const rows = await prisma.subprocessUserCompany.findMany({
    where: {
      companyUser: { user: { email: userEmail } },
      subprocess: { subprocess_url: INVOICES_URL },
    },
    include: {
      companyUser: {
        include: {
          company: { include: { sap_endpoints: true } },
        },
      },
    },
  });

  const byCompany = new Map<number, InvoicesCompanyAccess>();
  for (const row of rows) {
    const company = row.companyUser.company;
    if (byCompany.has(company.id_company)) continue;
    const ep = company.sap_endpoints.find((e) => e.is_active) ?? company.sap_endpoints[0] ?? null;
    byCompany.set(company.id_company, {
      idCompany: company.id_company,
      companyName: company.company,
      endpoint: ep
        ? {
            baseUrl: ep.base_url,
            username: ep.username ?? '',
            password: ep.password ?? '',
            companyDB: ep.client ?? '',
          }
        : null,
    });
  }
  return [...byCompany.values()].sort((a, b) => a.companyName.localeCompare(b.companyName, 'es'));
}

export function isCompanyReady(access: InvoicesCompanyAccess): boolean {
  return Boolean(access.endpoint && access.endpoint.baseUrl && access.endpoint.companyDB);
}

export async function getInvoicesCompany(userEmail: string, companyId: number): Promise<InvoicesCompanyAccess | null> {
  const access = await getInvoicesAccess(userEmail);
  const company = access.find((a) => a.idCompany === companyId);
  return company && isCompanyReady(company) ? company : null;
}

export function loginCompany(company: InvoicesCompanyAccess): Promise<SapSession> {
  const ep = company.endpoint!;
  return sapLogin({ baseUrl: ep.baseUrl, username: ep.username, password: ep.password, companyDB: ep.companyDB });
}

export function odataLiteral(value: string): string {
  return value.replace(/'/g, "''");
}

export function attachmentName(line: Record<string, unknown>): string {
  const base = String(line.FileName ?? '');
  const ext = line.FileExtension ? `.${String(line.FileExtension)}` : '';
  return ext && !base.toLowerCase().endsWith(ext.toLowerCase()) ? `${base}${ext}` : base;
}
