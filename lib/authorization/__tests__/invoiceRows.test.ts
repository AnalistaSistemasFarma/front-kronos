import { describe, expect, it } from 'vitest';
import { isFirmaAuthorizationItem } from '../../orion/signerAuthMarkers';
import { dbNow, invoiceRowId, mergeByArrival, refreshInvoiceRows, toInvoiceRow, type InvoiceInboxItem } from '../invoiceRows';

const item = (over: Partial<InvoiceInboxItem> = {}): InvoiceInboxItem => ({
  companyId: 3,
  docEntry: 1520,
  company: 'Company A',
  cardName: 'Supplier A',
  cardCode: 'P001',
  invoiceNumber: 'FE-10',
  total: 1500000,
  currency: 'COP',
  createdAt: '2026-12-23T00:00:00Z',
  createdBy: 'Creator',
  department: 'IT',
  ...over,
});

describe('invoice rows', () => {
  it('gives each invoice a negative id that is unique across companies', () => {
    const ids = [
      invoiceRowId({ companyId: 1, docEntry: 11 }),
      invoiceRowId({ companyId: 11, docEntry: 1 }),
      invoiceRowId({ companyId: 1, docEntry: 12 }),
    ];
    expect(new Set(ids).size).toBe(3);
    expect(ids.every((id) => id < 0 && Number.isSafeInteger(id))).toBe(true);
  });

  it('maps an invoice to a pending row that is not a signature', () => {
    const row = toInvoiceRow(item());
    expect(row).toMatchObject({
      id_request_general: 1520,
      subject: 'Factura FE-10 · Supplier A',
      type_authorization: 'Facturas',
      status: 'pendiente',
      requester: 'Creator',
    });
    expect(row.invoice).toMatchObject({ companyId: 3, docEntry: 1520 });
    expect(row.invoice.summary).toMatch(/COP · IT$/);
    expect(isFirmaAuthorizationItem({ resolution: row.resolution, typeAuthorization: row.type_authorization })).toBe(false);
  });

  it('survives an invoice without number, supplier name or date', () => {
    const row = toInvoiceRow(item({ invoiceNumber: '', cardName: '', createdAt: null, createdBy: null }));
    expect(row.subject).toBe('Factura sin número · P001');
    expect(row.arrived_at).toBe('');
    expect(row.requester).toBe('—');
  });

  it('keeps the invoices decided in this visit and drops pending ones that left the inbox', () => {
    const decided = { ...toInvoiceRow(item({ docEntry: 1 })), status: 'autorizado' as const };
    const gone = toInvoiceRow(item({ docEntry: 2 }));
    const fresh = toInvoiceRow(item({ docEntry: 3 }));
    const rows = refreshInvoiceRows([decided, gone], [fresh]);
    expect(rows.map((r) => r.id_request_general).sort()).toEqual([1, 3]);
  });

  it('merges by arrival without reordering the tasks', () => {
    const tasks = [
      { id: 'a', arrived_at: '2026-12-24T10:00:00Z' },
      { id: 'b', arrived_at: '2026-12-20T10:00:00Z' },
      { id: 'c', arrived_at: '2026-12-22T10:00:00Z' },
    ];
    const invoices = [
      { id: 'x', arrived_at: '2026-12-23T00:00:00Z' },
      { id: 'y', arrived_at: '' },
    ];
    expect(mergeByArrival(tasks, invoices).map((r) => r.id)).toEqual(['a', 'x', 'b', 'c', 'y']);
    expect(mergeByArrival([], invoices)).toHaveLength(2);
  });

  it('writes the current time as Colombia wall time', () => {
    expect(dbNow(new Date('2026-12-24T03:00:00Z'))).toBe('2026-12-23T22:00:00.000Z');
  });
});
