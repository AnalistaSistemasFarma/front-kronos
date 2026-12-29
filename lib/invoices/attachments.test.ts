import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
const h = vi.hoisted(() => ({ sapGet: vi.fn(), sapGetBinary: vi.fn(), sapUploadFiles: vi.fn() }));
vi.mock('../sap/serviceLayer', async (original) => ({ ...(await original<typeof import('../sap/serviceLayer')>()), ...h }));
vi.mock('./access', () => ({ attachmentName: (l: Record<string, unknown>) => `${l.FileName}.${l.FileExtension}` }));

import type { SapSession } from '../sap/serviceLayer';
import { invoiceFile, orderFiles, uploadInvoiceAttachment } from './attachments';

const sap = { companyDB: 'TEST' } as SapSession;
const draft = (AttachmentEntry: number | null) => ({
  AttachmentEntry,
  DocumentLines: [{ BaseType: 22, BaseEntry: 50, BaseLine: 0, Quantity: 1 }],
});
const FILES: Record<string, string> = { 'Attachments2(7)': 'invoice', 'Attachments2(9)': 'quote' };

beforeEach(() => {
  Object.values(h).forEach((f) => f.mockReset());
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  h.sapGet.mockImplementation(async (_sap: SapSession, path: string) => {
    if (path.startsWith('PurchaseOrders(50)')) return { DocNum: 500, AttachmentEntry: 9 };
    if (FILES[path]) return { Attachments2_Lines: [{ LineNum: 1, FileName: FILES[path], FileExtension: 'pdf' }] };
    throw new Error(`unexpected ${path}`);
  });
  h.sapGetBinary.mockResolvedValue({ data: Buffer.from('x'), contentType: 'application/pdf' });
});

describe('files of an invoice and of its order', () => {
  it('shows the files of the order apart', async () => {
    expect(await orderFiles(sap, draft(7))).toEqual([
      { orderDocEntry: 50, orderDocNum: 500, files: [{ line: 1, name: 'quote.pdf', date: null }] },
    ]);
  });

  it('does not repeat them in the old invoices that share the attachment', async () => {
    expect(await orderFiles(sap, draft(9))).toEqual([]);
  });

  it('an order that cannot be read does not stop the invoice', async () => {
    h.sapGet.mockRejectedValue(new Error('down'));
    expect(await orderFiles(sap, draft(7))).toEqual([]);
  });

  it('opens a file of the invoice or of its order, never of another order', async () => {
    expect((await invoiceFile(sap, draft(7), { line: 1, order: null }))?.name).toBe('invoice.pdf');
    expect((await invoiceFile(sap, draft(7), { line: 1, order: 50 }))?.name).toBe('quote.pdf');
    h.sapGet.mockClear();
    expect(await invoiceFile(sap, draft(7), { line: 1, order: 51 })).toBeNull();
    expect(h.sapGet).not.toHaveBeenCalled();
  });
});

describe('uploadInvoiceAttachment', () => {
  const pdf = new File(['x'], 'invoice.pdf', { type: 'application/pdf' });

  it('always creates a new attachment', async () => {
    h.sapUploadFiles.mockResolvedValue({ AbsoluteEntry: 77 });
    expect(await uploadInvoiceAttachment(sap, [pdf])).toBe(77);
    expect(h.sapUploadFiles.mock.calls[0][1]).toBe('Attachments2');
    expect(h.sapUploadFiles.mock.calls[0][3]).toBe('POST');
  });

  it('goes on without it when SAP refuses it', async () => {
    h.sapUploadFiles.mockRejectedValue(new Error('refused'));
    expect(await uploadInvoiceAttachment(sap, [pdf])).toBeNull();
  });
});
