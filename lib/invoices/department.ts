import { isSapsendDepartment } from '../sapsend/departments';
import { brandName } from '../brand/config';

export type InvoiceDepartment = { source: 'synerlink'; id: number } | { source: 'sapsend'; id: number };

export interface UserDepartments {
  departmentIds: number[];
  sapsendDepartmentId: number | null;
}

export function normalizeDepartmentId(value: unknown): number | null {
  if (value == null) return null;
  const text = String(value).trim();
  if (!/^\d+$/.test(text)) return null;
  const id = Number(text);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
}

/**
 * U_SL_Dep with a value: a SynerLink department, compared with the departments of the user.
 * U_SL_Dep empty: U_SEND_Dep, a department of the fixed SAPSEND table of the company.
 */
export function resolveInvoiceDepartment(
  draft: { U_SL_Dep?: unknown; U_SEND_Dep?: unknown },
  companyId: number
): InvoiceDepartment | null {
  if (String(draft.U_SL_Dep ?? '').trim() !== '') {
    const synerlink = normalizeDepartmentId(draft.U_SL_Dep);
    return synerlink != null ? { source: 'synerlink', id: synerlink } : null;
  }

  const sapsend = normalizeDepartmentId(draft.U_SEND_Dep);
  if (sapsend != null && isSapsendDepartment(sapsend, companyId)) return { source: 'sapsend', id: sapsend };

  return null;
}

export function matchesUserDepartment(department: InvoiceDepartment | null, user: UserDepartments): boolean {
  if (!department) return false;
  if (department.source === 'synerlink') return user.departmentIds.includes(department.id);
  return user.sapsendDepartmentId != null && user.sapsendDepartmentId === department.id;
}

export function departmentHeader(department: InvoiceDepartment): { U_SL_Dep: string } | { U_SEND_Dep: string } {
  return department.source === 'synerlink' ? { U_SL_Dep: String(department.id) } : { U_SEND_Dep: String(department.id) };
}

export function parseDepartmentFilter(value: unknown, companyId: number): InvoiceDepartment | null {
  const match = /^(synerlink|sapsend):(\d+)$/.exec(String(value ?? '').trim());
  if (!match) return null;
  const id = normalizeDepartmentId(match[2]);
  if (id == null) return null;
  if (match[1] === 'sapsend') return isSapsendDepartment(id, companyId) ? { source: 'sapsend', id } : null;
  return { source: 'synerlink', id };
}

export function departmentFilterClause(department: InvoiceDepartment): string {
  if (department.source === 'synerlink') return `U_SL_Dep eq '${department.id}'`;
  return `U_SEND_Dep eq '${department.id}' and (U_SL_Dep eq null or U_SL_Dep eq '')`;
}

export interface CompanyInvoiceAuthorizer {
  id: string;
  name: string;
  email: string;
  departments: { id: number; name: string }[];
}

export type AuthorizerChoice<T extends CompanyInvoiceAuthorizer = CompanyInvoiceAuthorizer> =
  | { ok: true; authorizer: T; department: { source: 'synerlink'; id: number } }
  | { ok: false; error: string };

export function checkAuthorizerChoice<T extends CompanyInvoiceAuthorizer>(
  authorizers: T[],
  authorizerId: unknown,
  departmentId: unknown,
  creatorId: string
): AuthorizerChoice<T> {
  const id = String(authorizerId ?? '').trim();
  if (!id) return { ok: false, error: 'Elige el autorizador de la factura. No se creó nada.' };
  if (id === creatorId) return { ok: false, error: 'Quien creó la factura no puede ser su autorizador. No se creó nada.' };
  const authorizer = authorizers.find((a) => a.id === id);
  if (!authorizer) {
    return {
      ok: false,
      error: 'El autorizador elegido no puede autorizar facturas en esta empresa. No se creó nada.',
    };
  }
  if (authorizer.departments.length === 0) {
    return { ok: false, error: `${authorizer.name} no tiene departamento en ${brandName()}. No se creó nada.` };
  }
  const requested = normalizeDepartmentId(departmentId);
  const chosen =
    authorizer.departments.length === 1 && requested == null
      ? authorizer.departments[0]
      : authorizer.departments.find((d) => d.id === requested);
  if (!chosen) {
    return { ok: false, error: `Elige uno de los departamentos de ${authorizer.name}. No se creó nada.` };
  }
  return { ok: true, authorizer, department: { source: 'synerlink', id: chosen.id } };
}
