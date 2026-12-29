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
  choose: vi.fn(),
  emails: vi.fn(),
  header: vi.fn(),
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
vi.mock('../../../../lib/invoices/authorization', () => ({
  invoiceAuthorizerEmails: h.emails,
  validateInvoiceAuthorizerChoice: h.choose,
}));
vi.mock('../../../../lib/invoices/assigneeFields', () => ({
  assigneeIdError: () => null,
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
  assigneeHeader: h.header,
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

function request(extra: Record<string, string> = {}) {
  const form = new FormData();
  for (const [field, value] of Object.entries(extra)) form.set(field, value);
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
  h.emails.mockResolvedValue([]);
  h.header.mockReturnValue({});
});

describe('invoice with order: who authorizes', () => {
  const person = { id: 'u2', name: 'Ana', email: 'ana@test.local', sapsendUserId: 8, sapsendDepartmentId: 4 };
  const direct = { DocEntry: 50, DocNum: 500, CardCode: 'P1', DocumentStatus: 'bost_Open', DocumentLines: [{ LineNum: 0, RemainingOpenQuantity: 5 }] };

  it('is the owner of the order when nobody is chosen', async () => {
    await POST(request());
    expect(h.choose).not.toHaveBeenCalled();
    expect(h.header.mock.calls[0][0]).toEqual({ source: 'sapsend', id: 1 });
  });

  it('an order without department asks for a person and does not create anything', async () => {
    h.sapGet.mockResolvedValue(direct);
    const res = await POST(request());
    expect(res.status).toBe(400);
    expect((await res.json()).error).toContain('Elige quién autoriza');
    expect(h.sapPost).not.toHaveBeenCalled();
  });

  it('the chosen person and department go to the invoice, the notice and the record; the order is not changed', async () => {
    h.sapGet.mockResolvedValue(direct);
    const department = { source: 'synerlink', id: 9 };
    h.choose.mockResolvedValue({ ok: true, department, authorizer: person });
    expect((await POST(request({ authorizerId: 'u2', departmentId: '9' }))).status).toBe(200);
    expect(h.choose).toHaveBeenCalledWith(1, 'u2', '9', 'u1');
    expect(h.header).toHaveBeenCalledWith(department, person, 4);
    expect(h.emails).toHaveBeenCalledWith(1, department, person);
    expect(h.record.mock.calls[0][3]).toEqual(department);
    expect(h.sapPatch).not.toHaveBeenCalled();
  });

  it('refuses a person that cannot authorize', async () => {
    h.choose.mockResolvedValue({ ok: false, error: 'No puede' });
    expect((await POST(request({ authorizerId: 'u1', departmentId: '9' }))).status).toBe(400);
    expect(h.sapPost).not.toHaveBeenCalled();
  });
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
