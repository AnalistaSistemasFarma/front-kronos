import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
const h = vi.hoisted(() => ({
  sapGet: vi.fn(),
  sapPost: vi.fn(),
  sapPatch: vi.fn(),
  sapDelete: vi.fn(),
  sapUploadFiles: vi.fn(),
  record: vi.fn(),
  notify: vi.fn(),
}));
vi.mock('../../../../lib/sap/serviceLayer', async (original) => ({
  ...(await original<typeof import('../../../../lib/sap/serviceLayer')>()),
  sapGet: h.sapGet,
  sapPost: h.sapPost,
  sapPatch: h.sapPatch,
  sapDelete: h.sapDelete,
  sapUploadFiles: h.sapUploadFiles,
  sapLogout: vi.fn(),
}));
vi.mock('../../../../lib/chat/http', () => ({ resolveSessionUser: async () => ({ id: 'u1', email: 'creator@test.local' }) }));
vi.mock('../../../../lib/invoices/access', () => ({
  getInvoicesCompany: async () => ({ idCompany: 1 }),
  loginCompany: async () => ({ companyDB: 'TEST' }),
  attachmentName: () => '',
}));
vi.mock('../../../../lib/invoices/authorization', () => ({ invoiceAuthorizerEmails: async () => [] }));
vi.mock('../../../../lib/invoices/assigneeFields', () => ({
  hasAssigneeEmail: async () => true,
  writableHeader: (header: Record<string, unknown>) => header,
}));
vi.mock('../../../../lib/invoices/creationGuards', () => ({
  DuplicateCheckError: class extends Error {},
  InvoiceLockError: class extends Error {},
  findDuplicateInvoice: async () => null,
  invoiceNumberLock: () => 'number',
  purchaseOrderLock: () => 'order',
  readOrderDrafts: async () => ({ lines: [], synerlinkDrafts: [], firmInvoices: [] }),
  withInvoiceCreationLock: (_locks: string[], fn: () => Promise<unknown>) => fn(),
}));
vi.mock('../../../../lib/invoices/drafts', () => ({
  assigneeHeader: () => ({}),
  invoiceNumberError: () => null,
  invoicePdfError: () => null,
  notifyInvoiceAuthorizers: h.notify,
  readInvoiceConfig: async () => ({ ok: true, series: null, warehouse: null }),
  recordInvoiceDraft: h.record,
  SAPSEND_AUTHORIZERS: 51,
  SERIES_ERROR: '',
  uploadInvoicePdfs: async () => ({ folder: 'f', link: 'https://files.test.local/invoice.pdf' }),
}));

import { POST } from './route';

const ORDER_ATTACHMENT = 9;
const OWN_ATTACHMENT = 77;

function request() {
  const form = new FormData();
  form.set('companyId', '1');
  form.set('orderDocEntry', '50');
  form.set('invoiceNumber', 'FE-1');
  form.set('lines', JSON.stringify([{ lineNum: 0, quantity: 1 }]));
  form.append('files', new File(['x'], 'invoice.pdf', { type: 'application/pdf' }));
  return { formData: async () => form } as unknown as Parameters<typeof POST>[0];
}

beforeEach(() => {
  Object.values(h).forEach((f) => f.mockReset());
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  h.sapGet.mockResolvedValue({
    DocEntry: 50,
    DocNum: 500,
    CardCode: 'P1',
    DocumentStatus: 'bost_Open',
    U_SEND_Dep: '1',
    AttachmentEntry: ORDER_ATTACHMENT,
    DocumentLines: [{ LineNum: 0, RemainingOpenQuantity: 5 }],
  });
  h.sapUploadFiles.mockResolvedValue({ AbsoluteEntry: OWN_ATTACHMENT });
  h.sapPost.mockResolvedValue({ DocEntry: 10 });
});

describe('invoice with order: own attachment', () => {
  it('the draft points to its own attachment, not to the one of the order', async () => {
    expect((await POST(request())).status).toBe(200);
    expect(h.sapPost.mock.calls[0][2].AttachmentEntry).toBe(OWN_ATTACHMENT);
  });

  it('goes without attachment, never with the one of the order, when SAP refuses the upload', async () => {
    h.sapUploadFiles.mockRejectedValue(new Error('refused'));
    expect((await POST(request())).status).toBe(200);
    expect(h.sapPost.mock.calls[0][2].AttachmentEntry).toBeUndefined();
  });

  it('removing the draft does not touch the attachment of the order', async () => {
    h.record.mockRejectedValue(new Error('db'));
    expect((await POST(request())).status).toBe(500);
    // The removed draft never pointed to the attachment of the order, and nothing else was removed or changed.
    expect(h.sapPost.mock.calls[0][2].AttachmentEntry).not.toBe(ORDER_ATTACHMENT);
    expect(h.sapDelete.mock.calls.map((c) => c[1])).toEqual(['Drafts(10)']);
    expect(h.sapPatch).not.toHaveBeenCalled();
    expect(h.sapUploadFiles.mock.calls.map((c) => [c[1], c[3]])).toEqual([['Attachments2', 'POST']]);
    expect(h.notify).not.toHaveBeenCalled();
  });
});
