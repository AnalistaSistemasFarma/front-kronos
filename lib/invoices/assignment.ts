import { matchesUserDepartment, type CompanyInvoiceAuthorizer, type InvoiceDepartment, type UserDepartments } from './department';

/** Names in types_authorization. */
export const INVOICE_DEPARTMENT_TYPE = 'Facturas de mi Departamento';
export const INVOICE_ASSIGNED_TYPE = 'Facturas Asignadas';

/** Person assigned to authorize an invoice: U_SEND_UserId, U_SEND_UserEmail and U_SEND_UserName, as in SAPSEND. */
export interface InvoiceAssignee {
  sapsendUserId: number | null;
  email: string | null;
  name: string | null;
}

export interface InvoicePerson extends UserDepartments {
  email: string;
  sapsendUserId: number | null;
  /** Has INVOICE_DEPARTMENT_TYPE: every invoice of the department. */
  byDepartment: boolean;
  /** Has INVOICE_ASSIGNED_TYPE: only the invoices assigned to the person. */
  byAssignment: boolean;
}

export type InvoiceAuthorizerPerson = CompanyInvoiceAuthorizer & InvoicePerson;

const text = (value: unknown) => String(value ?? '').trim();

export function invoiceAssignee(draft: {
  U_SEND_UserId?: unknown;
  U_SEND_UserEmail?: unknown;
  U_SEND_UserName?: unknown;
}): InvoiceAssignee {
  const id = Number(text(draft.U_SEND_UserId));
  return {
    sapsendUserId: Number.isInteger(id) && id > 0 ? id : null,
    email: text(draft.U_SEND_UserEmail).toLowerCase() || null,
    name: text(draft.U_SEND_UserName) || null,
  };
}

/** By SAPSEND id when both have one; by email otherwise (many SynerLink users have no SAPSEND id). */
export function isAssignedTo(assignee: InvoiceAssignee, person: Pick<InvoicePerson, 'email' | 'sapsendUserId'>): boolean {
  if (assignee.sapsendUserId != null && person.sapsendUserId != null) return assignee.sapsendUserId === person.sapsendUserId;
  return assignee.email != null && assignee.email.trim().toLowerCase() === person.email.trim().toLowerCase();
}

/** The authorization type that opens the invoice to the person; null when none does. */
export function invoiceAccessType(
  person: InvoicePerson,
  department: InvoiceDepartment | null,
  assignee: InvoiceAssignee
): string | null {
  if (person.byAssignment && isAssignedTo(assignee, person)) return INVOICE_ASSIGNED_TYPE;
  if (person.byDepartment && matchesUserDepartment(department, person)) return INVOICE_DEPARTMENT_TYPE;
  return null;
}

export type AssigneeStatus = 'none' | 'can-authorize' | 'without-permission';

export function assigneeStatus(
  people: readonly InvoicePerson[],
  department: InvoiceDepartment | null,
  assignee: InvoiceAssignee
): AssigneeStatus {
  if (assignee.sapsendUserId == null && assignee.email == null) return 'none';
  const person = people.find((p) => isAssignedTo(assignee, p));
  return person && invoiceAccessType(person, department, assignee) ? 'can-authorize' : 'without-permission';
}

/** SAP header of a new assignee on an existing draft: replaces the previous person and department. */
export function reassignmentHeader(person: InvoiceAuthorizerPerson, departmentId: number): Record<string, string | number | null> {
  return {
    U_SL_Dep: String(departmentId),
    U_SEND_Dep: person.sapsendDepartmentId != null ? String(person.sapsendDepartmentId) : null,
    U_SEND_UserId: person.sapsendUserId,
    U_SEND_UserName: person.name,
    U_SEND_UserEmail: person.email,
  };
}

export const REASSIGNABLE_STATES = ['LA', 'NAD'];

/** Shown when a change was saved without the attachment (see draftPatch.ts). */
export const ATTACHMENT_CLEARED = 'SAP no encontró el anexo de la factura, así que se quitó para guardar el cambio.';
