import 'server-only';
import { sql, withMssqlPool } from '../mssqlPool';
import { prisma } from '../prisma';
import { sapLogin, type SapSession } from '../sap/serviceLayer';
import { sapsendDepartmentName } from '../sapsend/departments';
import { matchesUserDepartment, resolveInvoiceDepartment, type InvoiceDepartment, type UserDepartments } from './department';

export const INVOICE_AUTHORIZATION_TYPE = 'Facturas';

export interface InvoiceCompanyScope extends UserDepartments {
  companyId: number;
  company: string;
}

export interface InvoiceAuthorizer {
  id: string;
  name: string;
  email: string;
}

/** Companies where the user may authorize invoices, with the user's departments there. Empty without 'Facturas'. */
export async function getInvoiceAuthorizerScope(userId: string): Promise<InvoiceCompanyScope[]> {
  return withMssqlPool(async (pool) => {
    const result = await pool
      .request()
      .input('userId', sql.NVarChar, userId)
      .input('type', sql.NVarChar, INVOICE_AUTHORIZATION_TYPE).query(`
        SELECT DISTINCT c.id_company, c.company, cu.id_department_sapsend
          FROM user_types_authorization utp
         INNER JOIN types_authorization tp ON tp.id = utp.type_authorization
         INNER JOIN [user] u ON u.id = utp.id_user
         INNER JOIN company_user cu ON cu.id_user = u.id
         INNER JOIN company c ON c.id_company = cu.id_company
         WHERE tp.type_authorization = @type
           AND u.isActive = 1
           AND u.id = @userId;
        SELECT DISTINCT du.id_department FROM department_user du WHERE du.id_user = @userId;`);
    const [companies, departments] = result.recordsets as unknown as [
      { id_company: number; company: string; id_department_sapsend: number | null }[],
      { id_department: number }[],
    ];
    const departmentIds = departments.map((d) => Number(d.id_department));
    const byCompany = new Map<number, InvoiceCompanyScope>();
    for (const row of companies) {
      const current = byCompany.get(row.id_company);
      const sapsend = row.id_department_sapsend != null ? Number(row.id_department_sapsend) : null;
      if (current) {
        current.sapsendDepartmentId ??= sapsend;
        continue;
      }
      byCompany.set(row.id_company, {
        companyId: Number(row.id_company),
        company: row.company,
        departmentIds,
        sapsendDepartmentId: sapsend,
      });
    }
    return [...byCompany.values()].sort((a, b) => a.company.localeCompare(b.company, 'es'));
  });
}

/** Scope of ONE company, or null when the user may not authorize invoices there. */
export async function getInvoiceCompanyScope(userId: string, companyId: number): Promise<InvoiceCompanyScope | null> {
  const scope = await getInvoiceAuthorizerScope(userId);
  return scope.find((s) => s.companyId === companyId) ?? null;
}

export function canDecideInvoice(scope: InvoiceCompanyScope | null, department: InvoiceDepartment | null): boolean {
  return scope != null && matchesUserDepartment(department, scope);
}

/** Active users with 'Facturas' in the company whose department matches the invoice department. */
export async function listInvoiceAuthorizers(
  companyId: number,
  department: InvoiceDepartment | null
): Promise<InvoiceAuthorizer[]> {
  if (!department) return [];
  const departmentFilter =
    department.source === 'synerlink'
      ? `EXISTS (SELECT 1 FROM department_user du WHERE du.id_user = u.id AND du.id_department = @departmentId)`
      : // TODO: remove after SAPSEND shutdown.
        `cu.id_department_sapsend = @departmentId`;
  return withMssqlPool(async (pool) => {
    const result = await pool
      .request()
      .input('companyId', sql.Int, companyId)
      .input('departmentId', sql.Int, department.id)
      .input('type', sql.NVarChar, INVOICE_AUTHORIZATION_TYPE).query(`
        SELECT DISTINCT u.id AS id_username, u.name AS username, u.email
          FROM user_types_authorization utp
         INNER JOIN types_authorization tp ON tp.id = utp.type_authorization
         INNER JOIN [user] u ON u.id = utp.id_user
         INNER JOIN company_user cu ON cu.id_user = u.id
         INNER JOIN company c ON c.id_company = cu.id_company
         WHERE tp.type_authorization = @type
           AND u.isActive = 1
           AND c.id_company = @companyId
           AND ${departmentFilter}`);
    return (result.recordset as { id_username: string; username: string | null; email: string }[])
      .map((r) => ({ id: r.id_username, name: r.username || r.email, email: r.email }))
      .sort((a, b) => a.name.localeCompare(b.name, 'es'));
  });
}

/** Creator of a draft created in SynerLink; null for SAPSEND drafts. */
export async function getInvoiceCreator(
  companyId: number,
  docEntry: number
): Promise<{ id: string; email: string | null } | null> {
  const row = await prisma.supplierInvoiceDraft.findUnique({
    where: { company_id_draft_doc_entry: { company_id: companyId, draft_doc_entry: docEntry } },
    select: { created_by: true },
  });
  if (!row) return null;
  const user = await prisma.user.findUnique({ where: { id: row.created_by }, select: { email: true } });
  return { id: row.created_by, email: user?.email ?? null };
}

/** Readable name of an invoice department: SynerLink catalog, or the SAPSEND one marked as such. */
export async function invoiceDepartmentNames(departments: (InvoiceDepartment | null)[]): Promise<Map<string, string>> {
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
        : `${sapsendDepartmentName(d.id) ?? `Departamento ${d.id}`} (SAPSEND)`
    );
  }
  return names;
}

export const departmentKey = (d: InvoiceDepartment | null) => (d ? `${d.source}:${d.id}` : '');

/** SynerLink departments of a user (department_user), sorted by name. */
export async function listUserDepartments(userId: string): Promise<{ id: number; name: string }[]> {
  const rows = await prisma.departmentUser.findMany({
    where: { id_user: userId },
    select: { department: { select: { id_department: true, department: true } } },
  });
  const unique = new Map(rows.map((r) => [r.department.id_department, r.department.department]));
  return [...unique].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name, 'es'));
}

export type CreatorDepartmentResult =
  | { ok: true; department: { id: number; name: string } }
  | { ok: false; error: string };

/**
 * Department written in U_SL_Dep when a user creates an invoice: the only one they have,
 * or the one they chose when they have several (it must be theirs). Never trusted from the browser.
 */
export async function resolveCreatorDepartment(userId: string, requested: unknown): Promise<CreatorDepartmentResult> {
  const departments = await listUserDepartments(userId);
  if (departments.length === 0) {
    return {
      ok: false,
      error: 'Tu usuario no tiene departamento en SynerLink. Pide a sistemas que te lo asigne. No se creó nada.',
    };
  }
  if (departments.length === 1) return { ok: true, department: departments[0] };
  const id = Number(requested);
  const chosen = departments.find((d) => d.id === id);
  if (!chosen) return { ok: false, error: 'Elige el departamento de la factura entre los tuyos.' };
  return { ok: true, department: chosen };
}

/** SAP session of the company for authorization actions (they depend on the 'Facturas' rule, not on the board permission). */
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
/** U_SEND_State of an invoice waiting for authorization. */
export const PENDING_STATE = 'LA';

export type InvoiceAccess =
  | {
      ok: true;
      scope: InvoiceCompanyScope;
      department: InvoiceDepartment;
      creator: { id: string; email: string | null } | null;
      isCreator: boolean;
      /** Pending (LA) and the user is not the creator. */
      canDecide: boolean;
    }
  | { ok: false; status: number; error: string };

/**
 * The authorization rule for ONE draft, with the session user: type Facturas, company and
 * department. Used when opening the detail, reading the trace and deciding.
 */
export async function checkInvoiceAccess(
  userId: string,
  companyId: number,
  draft: Record<string, unknown>
): Promise<InvoiceAccess> {
  if (draft.DocObjectCode !== INVOICE_DRAFT_OBJECT) return { ok: false, status: 404, error: 'Factura no encontrada.' };
  const scope = await getInvoiceCompanyScope(userId, companyId);
  if (!scope) return { ok: false, status: 403, error: 'No tienes el permiso de autorizar facturas en esta empresa.' };
  const department = resolveInvoiceDepartment(draft);
  if (!department) return { ok: false, status: 403, error: 'La factura no tiene departamento: no está en ninguna bandeja.' };
  if (!canDecideInvoice(scope, department)) {
    return { ok: false, status: 403, error: 'Esta factura no es de tu departamento.' };
  }
  const docEntry = Number(draft.DocEntry);
  const creator = await getInvoiceCreator(companyId, docEntry);
  const isCreator = creator?.id === userId;
  const pending = String(draft.U_SEND_State ?? '').trim() === PENDING_STATE;
  return { ok: true, scope, department, creator, isCreator, canDecide: pending && !isCreator };
}
