import { beforeEach, describe, expect, it, vi } from 'vitest';

const existingSendFields = vi.hoisted(() => vi.fn());
vi.mock('../sales/sendFields', () => ({ existingSendFields }));

import { assigneeIdError, hasAssigneeEmail, selectFields, writableHeader } from './assigneeFields';
import type { SapSession } from '../sap/serviceLayer';

const sap = { companyDB: 'TEST' } as SapSession;

describe('optional assignee email in SAP', () => {
  beforeEach(() => existingSendFields.mockReset());

  it('knows whether the company has the field, and goes on without it when SAP does not answer', async () => {
    existingSendFields.mockResolvedValueOnce(new Set(['U_SEND_UserId', 'U_SEND_UserEmail']));
    expect(await hasAssigneeEmail(sap)).toBe(true);
    existingSendFields.mockResolvedValueOnce(new Set(['U_SEND_UserId']));
    expect(await hasAssigneeEmail(sap)).toBe(false);
    vi.spyOn(console, 'warn').mockImplementationOnce(() => undefined);
    existingSendFields.mockRejectedValueOnce(new Error('down'));
    expect(await hasAssigneeEmail(sap)).toBe(false);
  });

  it('never names the missing field in a read or a write', () => {
    const fields = ['DocEntry', 'U_SEND_UserId', 'U_SEND_UserEmail'];
    expect(selectFields(fields, true)).toBe('DocEntry,U_SEND_UserId,U_SEND_UserEmail');
    expect(selectFields(fields, false)).toBe('DocEntry,U_SEND_UserId');
    expect(writableHeader({ U_SEND_UserId: 1, U_SEND_UserEmail: 'a@b.co' }, false)).toEqual({ U_SEND_UserId: 1 });
    expect(writableHeader({ U_SEND_UserId: 1, U_SEND_UserEmail: 'a@b.co' }, true)).toHaveProperty('U_SEND_UserEmail');
  });

  it('refuses only the person who could not find the invoice', () => {
    const person = { name: 'Person', sapsendUserId: null, byDepartment: false };
    expect(assigneeIdError(person, false)).toContain('ID de SAPSEND');
    expect(assigneeIdError(person, true)).toBeNull();
    expect(assigneeIdError({ ...person, sapsendUserId: 7 }, false)).toBeNull();
    expect(assigneeIdError({ ...person, byDepartment: true }, false)).toBeNull();
  });
});
