import { isSapsendDepartment } from '../sapsend/departments';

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

export function resolveInvoiceDepartment(draft: { U_SL_Dep?: unknown; U_SEND_Dep?: unknown }): InvoiceDepartment | null {
  const synerlink = normalizeDepartmentId(draft.U_SL_Dep);
  if (synerlink != null) return { source: 'synerlink', id: synerlink };

  const sapsend = normalizeDepartmentId(draft.U_SEND_Dep);
  if (sapsend != null && isSapsendDepartment(sapsend)) return { source: 'sapsend', id: sapsend };

  return null;
}

export function matchesUserDepartment(department: InvoiceDepartment | null, user: UserDepartments): boolean {
  if (!department) return false;
  if (department.source === 'synerlink') return user.departmentIds.includes(department.id);
  return user.sapsendDepartmentId != null && user.sapsendDepartmentId === department.id;
}
