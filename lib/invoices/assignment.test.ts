import { describe, expect, it } from 'vitest';
import {
  assigneeStatus,
  INVOICE_ASSIGNED_TYPE,
  INVOICE_DEPARTMENT_TYPE,
  invoiceAccessType,
  invoiceAssignee,
  isAssignedTo,
  reassignmentHeader,
  type InvoiceAuthorizerPerson,
} from './assignment';
import type { InvoiceDepartment } from './department';

const person = (over: Partial<InvoiceAuthorizerPerson> = {}): InvoiceAuthorizerPerson => ({
  id: 'u1',
  name: 'Person One',
  email: 'one@example.com',
  departments: [{ id: 10, name: 'IT' }],
  departmentIds: [10],
  sapsendDepartmentId: 10,
  sapsendUserId: 11,
  byDepartment: false,
  byAssignment: false,
  ...over,
});
const it10: InvoiceDepartment = { source: 'synerlink', id: 10 };
const mine = invoiceAssignee({ U_SEND_UserId: 11, U_SEND_UserEmail: 'one@example.com' });
const other = invoiceAssignee({ U_SEND_UserId: 99, U_SEND_UserEmail: 'other@example.com' });

describe('invoice assignment', () => {
  it('compares the SAPSEND id when both have one, the email otherwise', () => {
    expect(isAssignedTo(mine, person())).toBe(true);
    expect(isAssignedTo(invoiceAssignee({ U_SEND_UserId: 99, U_SEND_UserEmail: 'one@example.com' }), person())).toBe(false);
    expect(isAssignedTo(invoiceAssignee({ U_SEND_UserId: 99, U_SEND_UserEmail: 'ONE@example.com ' }), person({ sapsendUserId: null }))).toBe(true);
    expect(isAssignedTo(invoiceAssignee({ U_SEND_UserEmail: 'one@example.com' }), person())).toBe(true);
    expect(isAssignedTo(invoiceAssignee({}), person({ sapsendUserId: null }))).toBe(false);
  });

  it('assigned type: only the own invoices, even without department', () => {
    const p = person({ byAssignment: true });
    expect(invoiceAccessType(p, it10, mine)).toBe(INVOICE_ASSIGNED_TYPE);
    expect(invoiceAccessType(p, null, mine)).toBe(INVOICE_ASSIGNED_TYPE);
    expect(invoiceAccessType(p, it10, other)).toBeNull();
  });

  it('department type: every invoice of the department and none of another', () => {
    const p = person({ byDepartment: true });
    expect(invoiceAccessType(p, it10, other)).toBe(INVOICE_DEPARTMENT_TYPE);
    expect(invoiceAccessType(p, { source: 'sapsend', id: 10 }, other)).toBe(INVOICE_DEPARTMENT_TYPE);
    expect(invoiceAccessType(p, { source: 'synerlink', id: 6 }, mine)).toBeNull();
    expect(invoiceAccessType(p, null, mine)).toBeNull();
  });

  it('both types add up; no type sees nothing', () => {
    const both = person({ byDepartment: true, byAssignment: true });
    expect(invoiceAccessType(both, it10, mine)).toBe(INVOICE_ASSIGNED_TYPE);
    expect(invoiceAccessType(both, it10, other)).toBe(INVOICE_DEPARTMENT_TYPE);
    expect(invoiceAccessType(person(), it10, mine)).toBeNull();
  });

  it('tells when the assignee cannot authorize the invoice', () => {
    expect(assigneeStatus([person({ byAssignment: true })], it10, mine)).toBe('can-authorize');
    expect(assigneeStatus([person({ byDepartment: true })], { source: 'synerlink', id: 6 }, mine)).toBe('without-permission');
    expect(assigneeStatus([person({ byAssignment: true })], it10, other)).toBe('without-permission');
    expect(assigneeStatus([], it10, invoiceAssignee({}))).toBe('none');
  });

  it('clears the SAPSEND id and department of the previous person', () => {
    expect(reassignmentHeader(person({ sapsendUserId: null, sapsendDepartmentId: null }), 24)).toEqual({
      U_SL_Dep: '24',
      U_SEND_Dep: null,
      U_SEND_UserId: null,
      U_SEND_UserName: 'Person One',
      U_SEND_UserEmail: 'one@example.com',
    });
  });
});
