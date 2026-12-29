import { describe, expect, it } from 'vitest';
import { matchesUserDepartment, normalizeDepartmentId, resolveInvoiceDepartment } from './department';

const FARMALOGICA = 1;
const RYAN = 2;
const accounting = { departmentIds: [1], sapsendDepartmentId: 2 }; // SynerLink 1 = SAPSEND 2
const management = { departmentIds: [2], sapsendDepartmentId: 5 }; // SynerLink 2 = SAPSEND 5
const administration = { departmentIds: [5], sapsendDepartmentId: 1 };
const logistics = { departmentIds: [6], sapsendDepartmentId: 6 };
const design = { departmentIds: [24], sapsendDepartmentId: null };
const everyone = [accounting, management, administration, logistics, design];

const viewers = (draft: { U_SL_Dep?: unknown; U_SEND_Dep?: unknown }) =>
  everyone.filter((u) => matchesUserDepartment(resolveInvoiceDepartment(draft, FARMALOGICA), u));

describe('resolveInvoiceDepartment + matchesUserDepartment', () => {
  it('created in SynerLink by Accounting: U_SL_Dep 1', () => {
    expect(resolveInvoiceDepartment({ U_SL_Dep: '1', U_SEND_Dep: null }, FARMALOGICA)).toEqual({ source: 'synerlink', id: 1 });
    expect(viewers({ U_SL_Dep: '1', U_SEND_Dep: null })).toEqual([accounting]);
  });

  it('created in SAPSEND by Accounting: U_SEND_Dep 2 goes to the SAPSEND mapping, not to department_user 2', () => {
    expect(resolveInvoiceDepartment({ U_SL_Dep: null, U_SEND_Dep: '2' }, FARMALOGICA)).toEqual({ source: 'sapsend', id: 2 });
    expect(viewers({ U_SL_Dep: null, U_SEND_Dep: '2' })).toEqual([accounting]);
  });

  it('created in SAPSEND by Management: U_SEND_Dep 5 is seen by Management, not by Administration', () => {
    expect(viewers({ U_SL_Dep: '', U_SEND_Dep: 5 })).toEqual([management]);
  });

  it('both fields with a value: U_SL_Dep wins', () => {
    expect(resolveInvoiceDepartment({ U_SL_Dep: '6', U_SEND_Dep: '2' }, FARMALOGICA)).toEqual({ source: 'synerlink', id: 6 });
    expect(viewers({ U_SL_Dep: '6', U_SEND_Dep: '2' })).toEqual([logistics]);
  });

  it('U_SL_Dep with a value that is not a department: does not fall back to U_SEND_Dep', () => {
    expect(resolveInvoiceDepartment({ U_SL_Dep: 'abc', U_SEND_Dep: '2' }, FARMALOGICA)).toBeNull();
    expect(resolveInvoiceDepartment({ U_SL_Dep: '  ', U_SEND_Dep: '2' }, FARMALOGICA)).toEqual({ source: 'sapsend', id: 2 });
  });

  it('SynerLink only department 24', () => {
    expect(viewers({ U_SL_Dep: '24' })).toEqual([design]);
  });

  it('no department: nobody', () => {
    expect(resolveInvoiceDepartment({ U_SL_Dep: null, U_SEND_Dep: null }, FARMALOGICA)).toBeNull();
    expect(viewers({ U_SL_Dep: null, U_SEND_Dep: null })).toEqual([]);
  });

  it('unknown SAPSEND id 99: no department', () => {
    expect(resolveInvoiceDepartment({ U_SL_Dep: null, U_SEND_Dep: '99' }, FARMALOGICA)).toBeNull();
    expect(viewers({ U_SEND_Dep: '99' })).toEqual([]);
  });

  it('Ryan has departments 20 to 22 in SAPSEND', () => {
    expect(resolveInvoiceDepartment({ U_SEND_Dep: '20' }, RYAN)).toEqual({ source: 'sapsend', id: 20 });
    expect(resolveInvoiceDepartment({ U_SEND_Dep: '20' }, FARMALOGICA)).toBeNull();
  });

  it('SAPSEND ids 20-24 do not exist in the common list of SAPSEND', () => {
    expect(resolveInvoiceDepartment({ U_SEND_Dep: '24' }, FARMALOGICA)).toBeNull();
  });
});

describe('normalizeDepartmentId', () => {
  it.each([
    [' 7 ', 7],
    [7, 7],
    ['0', null],
    ['abc', null],
    ['', null],
    ['   ', null],
    [null, null],
    [undefined, null],
    ['-3', null],
    ['2.5', null],
  ])('%j -> %j', (input, expected) => {
    expect(normalizeDepartmentId(input)).toBe(expected);
  });
});
