import 'server-only';
import { sql, withMssqlPool } from '../mssqlPool';
import { prisma } from '../prisma';
import { sapLogin, type SapSession } from '../sap/serviceLayer';
import { sapsendDepartmentName } from '../sapsend/departments';
import {
  INVOICE_ASSIGNED_TYPE,
  INVOICE_DEPARTMENT_TYPE,
  invoiceAccessType,
  invoiceAssignee,
  type InvoiceAssignee,
  type InvoiceAuthorizerPerson,
  type InvoicePerson,
} from './assignment';
import { checkAuthorizerChoice, resolveInvoiceDepartment, type AuthorizerChoice, type InvoiceDepartment } from './department';

/** One row per user with an invoice authorization type; by_department is null for the others. */
const PERMISSIONS_APPLY = `
  CROSS APPLY (
    SELECT MAX(CASE WHEN tp.type_authorization = @departmentType THEN 1 ELSE 0 END) AS by_department,
           MAX(CASE WHEN tp.type_authorization = @assignedType THEN 1 ELSE 0 END) AS by_assignment
      FROM user_types_authorization utp
     INNER JOIN types_authorization tp ON tp.id = utp.type_authorization
     WHERE utp.id_user = u.id
       AND tp.type_authorization IN (@departmentType, @assignedType)
  ) p`;

export interface InvoiceCompanyScope extends InvoicePerson {
  companyId: number;
  company: string;
}

export async function getInvoiceAuthorizerScope(userId: string): Promise<InvoiceCompanyScope[]> {
  return withMssqlPool(async (pool) => {
    const result = await pool
      .request()
      .input('userId', sql.NVarChar, userId)
      .input('departmentType', sql.NVarChar, INVOICE_DEPARTMENT_TYPE)
      .input('assignedType', sql.NVarChar, INVOICE_ASSIGNED_TYPE).query(`
        SELECT DISTINCT c.id_company, c.company, cu.id_department_sapsend, cu.id_user_sapsend, u.email, p.by_department, p.by_assignment
          FROM [user] u
         INNER JOIN company_user cu ON cu.id_user = u.id
         INNER JOIN company c ON c.id_company = cu.id_company
         ${PERMISSIONS_APPLY}
         WHERE u.id = @userId
           AND u.isActive = 1
           AND p.by_department IS NOT NULL;
        SELECT DISTINCT du.id_department FROM department_user du WHERE du.id_user = @userId;`);
    const [companies, departments] = result.recordsets as unknown as [
      {
        id_company: number;
        company: string;
        id_department_sapsend: number | null;
        id_user_sapsend: number | null;
        email: string;
        by_department: number;
        by_assignment: number;
      }[],
      { id_department: number }[],
    ];
    const departmentIds = departments.map((d) => Number(d.id_department));
    const byCompany = new Map<number, InvoiceCompanyScope>();
    for (const row of companies) {
      const current = byCompany.get(row.id_company);
      const sapsend = row.id_department_sapsend != null ? Number(row.id_department_sapsend) : null;
      const sapsendUser = row.id_user_sapsend != null ? Number(row.id_user_sapsend) : null;
      if (current) {
        current.sapsendDepartmentId ??= sapsend;
        current.sapsendUserId ??= sapsendUser;
        continue;
      }
      byCompany.set(row.id_company, {
        companyId: Number(row.id_company),
        company: row.company,
        departmentIds,
        sapsendDepartmentId: sapsend,
        sapsendUserId: sapsendUser,
        email: row.email,
        byDepartment: row.by_department === 1,
        byAssignment: row.by_assignment === 1,
      });
    }
    return [...byCompany.values()].sort((a, b) => a.company.localeCompare(b.company, 'es'));
  });
}

export async function getInvoiceCompanyScope(userId: string, companyId: number): Promise<InvoiceCompanyScope | null> {
  const scope = await getInvoiceAuthorizerScope(userId);
  return scope.find((s) => s.companyId === companyId) ?? null;
}

/** People who can authorize an invoice of this department and assignee. */
export async function listInvoiceAuthorizers(
  companyId: number,
  department: InvoiceDepartment | null,
  assignee: InvoiceAssignee
): Promise<InvoiceAuthorizerPerson[]> {
  return (await listCompanyInvoiceAuthorizers(companyId)).filter((p) => invoiceAccessType(p, department, assignee) != null);
}

/** Emails to notify. The invoice already exists: a failure here only leaves it without notification. */
export async function invoiceAuthorizerEmails(
  companyId: number,
  department: InvoiceDepartment,
  assignee: InvoiceAssignee
): Promise<string[]> {
  try {
    return (await listInvoiceAuthorizers(companyId, department, assignee)).map((p) => p.email);
  } catch (error) {
    console.error(`Invoices: cannot read the authorizers to notify (company ${companyId}).`, error);
    return [];
  }
}

export interface InvoiceCreator {
  id: string;
  name: string | null;
  email: string | null;
}

const CREATOR_CHUNK = 1000;

/** Creators of the drafts made in SynerLink. SAPSEND does not store who creates an invoice. */
export async function invoiceCreators(companyId: number, docEntries: number[]): Promise<Map<number, InvoiceCreator>> {
  const drafts: { draft_doc_entry: number; created_by: string }[] = [];
  for (let i = 0; i < docEntries.length; i += CREATOR_CHUNK) {
    drafts.push(
      ...(await prisma.supplierInvoiceDraft.findMany({
        where: { company_id: companyId, draft_doc_entry: { in: docEntries.slice(i, i + CREATOR_CHUNK) } },
        select: { draft_doc_entry: true, created_by: true },
      }))
    );
  }
  const ids = [...new Set(drafts.map((d) => d.created_by))];
  const users = ids.length
    ? await prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true, name: true, email: true } })
    : [];
  const byId = new Map(users.map((u) => [u.id, u]));
  return new Map(
    drafts.map((d) => {
      const user = byId.get(d.created_by);
      return [d.draft_doc_entry, { id: d.created_by, name: user?.name ?? null, email: user?.email ?? null }];
    })
  );
}

export async function getInvoiceCreator(companyId: number, docEntry: number): Promise<InvoiceCreator | null> {
  return (await invoiceCreators(companyId, [docEntry])).get(docEntry) ?? null;
}

/** Names for the departments of ONE company: the same SAPSEND id is another department in another company. */
export async function invoiceDepartmentNames(
  departments: (InvoiceDepartment | null)[],
  companyId: number
): Promise<Map<string, string>> {
  const synerlinkIds = [...new Set(departments.filter((d) => d?.source === 'synerlink').map((d) => d!.id))];
  const rows = synerlinkIds.length
    ? await prisma.department.findMany({
        where: { id_department: { in: synerlinkIds } },
        select: { id_department: true, department: true },
      })
    : [];
  const names = new Map<string, string>();
  for (const r of rows) names.set(`synerlink:${r.id_department}`, r.department);
  for (const d of departments) {
    if (!d) continue;
    const key = `${d.source}:${d.id}`;
    if (names.has(key)) continue;
    names.set(
      key,
      d.source === 'synerlink'
        ? `Departamento ${d.id}`
        : `${sapsendDepartmentName(d.id, companyId) ?? `Departamento ${d.id}`} (SAPSEND)`
    );
  }
  return names;
}

export const departmentKey = (d: InvoiceDepartment | null) => (d ? `${d.source}:${d.id}` : '');

/** Everybody with an invoice authorization type in the company, one row per person. */
export async function listCompanyInvoiceAuthorizers(companyId: number): Promise<InvoiceAuthorizerPerson[]> {
  return withMssqlPool(async (pool) => {
    const result = await pool
      .request()
      .input('companyId', sql.Int, companyId)
      .input('departmentType', sql.NVarChar, INVOICE_DEPARTMENT_TYPE)
      .input('assignedType', sql.NVarChar, INVOICE_ASSIGNED_TYPE).query(`
        SELECT u.id, u.name, u.email, p.by_department, p.by_assignment, m.id_user_sapsend, m.id_department_sapsend,
               (SELECT DISTINCT d.id_department AS id, d.department AS name
                  FROM department_user du
                 INNER JOIN department d ON d.id_department = du.id_department
                 WHERE du.id_user = u.id
                   FOR JSON PATH) AS departments
          FROM [user] u
          ${PERMISSIONS_APPLY}
         CROSS APPLY (
           SELECT TOP 1 cu.id_user_sapsend, cu.id_department_sapsend
             FROM company_user cu
            WHERE cu.id_user = u.id AND cu.id_company = @companyId
            ORDER BY CASE WHEN cu.id_user_sapsend IS NULL THEN 1 ELSE 0 END
         ) m
         WHERE u.isActive = 1
           AND p.by_department IS NOT NULL`);
    return (
      result.recordset as {
        id: string;
        name: string | null;
        email: string;
        by_department: number;
        by_assignment: number;
        id_user_sapsend: number | null;
        id_department_sapsend: number | null;
        departments: string | null;
      }[]
    )
      .map((row) => {
        const departments = (JSON.parse(row.departments ?? '[]') as { id: number; name: string }[]).sort((x, y) =>
          x.name.localeCompare(y.name, 'es')
        );
        return {
          id: row.id,
          name: row.name?.trim() || row.email,
          email: row.email,
          departments,
          departmentIds: departments.map((d) => d.id),
          sapsendDepartmentId: row.id_department_sapsend,
          sapsendUserId: row.id_user_sapsend,
          byDepartment: row.by_department === 1,
          byAssignment: row.by_assignment === 1,
        };
      })
      .sort((a, b) => a.name.localeCompare(b.name, 'es'));
  });
}

export async function validateInvoiceAuthorizerChoice(
  companyId: number,
  authorizerId: unknown,
  departmentId: unknown,
  creatorId: string
): Promise<AuthorizerChoice<InvoiceAuthorizerPerson>> {
  return checkAuthorizerChoice(await listCompanyInvoiceAuthorizers(companyId), authorizerId, departmentId, creatorId);
}

export async function invoiceCompanySap(companyId: number): Promise<SapSession> {
  const company = await prisma.company.findUnique({
    where: { id_company: companyId },
    include: { sap_endpoints: true },
  });
  const ep = company?.sap_endpoints.find((e) => e.is_active) ?? company?.sap_endpoints[0];
  if (!ep?.base_url || !ep.client) throw new Error(`La empresa ${companyId} no tiene conexión SAP configurada.`);
  return sapLogin({ baseUrl: ep.base_url, username: ep.username ?? '', password: ep.password ?? '', companyDB: ep.client });
}

export const INVOICE_DRAFT_OBJECT = 'oPurchaseInvoices';
export const PENDING_STATE = 'LA';

export type InvoiceAccess =
  | {
      ok: true;
      scope: InvoiceCompanyScope;
      department: InvoiceDepartment | null;
      assignee: InvoiceAssignee;
      creator: InvoiceCreator | null;
      isCreator: boolean;
      canDecide: boolean;
    }
  | { ok: false; status: number; error: string };

export async function checkInvoiceAccess(
  userId: string,
  companyId: number,
  draft: Record<string, unknown>
): Promise<InvoiceAccess> {
  if (draft.DocObjectCode !== INVOICE_DRAFT_OBJECT) return { ok: false, status: 404, error: 'Factura no encontrada.' };
  const scope = await getInvoiceCompanyScope(userId, companyId);
  if (!scope) return { ok: false, status: 403, error: 'No tienes el permiso de autorizar facturas en esta empresa.' };
  const department = resolveInvoiceDepartment(draft, companyId);
  const assignee = invoiceAssignee(draft);
  if (!invoiceAccessType(scope, department, assignee)) {
    return {
      ok: false,
      status: 403,
      error: scope.byDepartment
        ? 'Esta factura no es de tu departamento ni está asignada a ti con el permiso de facturas asignadas.'
        : 'Esta factura no está asignada a ti.',
    };
  }
  const docEntry = Number(draft.DocEntry);
  const creator = await getInvoiceCreator(companyId, docEntry);
  const isCreator = creator?.id === userId;
  const pending = String(draft.U_SEND_State ?? '').trim() === PENDING_STATE;
  return { ok: true, scope, department, assignee, creator, isCreator, canDecide: pending && !isCreator };
}
