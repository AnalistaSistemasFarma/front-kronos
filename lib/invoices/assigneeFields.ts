import { existingSendFields } from '../sales/sendFields';
import type { SapSession } from '../sap/serviceLayer';
import type { InvoicePerson } from './assignment';

const EMAIL_FIELD = 'U_SEND_UserEmail';

/**
 * U_SEND_UserEmail does not exist in every company (GSS has none) and SAP refuses a whole read or write that
 * names an unknown field. When it is missing, or when it cannot be checked, the assignee works by id only.
 */
export async function hasAssigneeEmail(sap: SapSession): Promise<boolean> {
  try {
    return (await existingSendFields(sap, 'ODRF')).has(EMAIL_FIELD);
  } catch (error) {
    console.warn(`Invoices: cannot read the SAP fields of ${sap.companyDB}; continuing without ${EMAIL_FIELD}.`, error);
    return false;
  }
}

/** The $select without the email when the company does not have it. */
export function selectFields(fields: readonly string[], withEmail: boolean): string {
  return fields.filter((f) => withEmail || f !== EMAIL_FIELD).join(',');
}

export function writableHeader<T extends Record<string, unknown>>(header: T, withEmail: boolean): Record<string, unknown> {
  if (withEmail) return header;
  return Object.fromEntries(Object.entries(header).filter(([field]) => field !== EMAIL_FIELD));
}

/** Without the email field, a person who only sees assigned invoices needs the SAPSEND id to find this one. */
export function assigneeIdError(person: Pick<InvoicePerson, 'sapsendUserId' | 'byDepartment'> & { name: string }, withEmail: boolean): string | null {
  if (withEmail || person.sapsendUserId != null || person.byDepartment) return null;
  return `${person.name} no tiene ID de SAPSEND en esta empresa y no podría ver la factura. Pide a sistemas que lo asigne o elige a otra persona.`;
}
