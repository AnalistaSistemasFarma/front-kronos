import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
const h = vi.hoisted(() => ({ send: vi.fn(), config: vi.fn(), purchasing: vi.fn() }));
vi.mock('../email/sendServerMessage', () => ({ sendServerMessage: h.send }));
vi.mock('../notificationEvents', () => ({ fireAndForgetNotification: () => undefined }));
vi.mock('../prisma', () => ({
  prisma: {
    supplierInvoiceEmailConfig: { findUnique: h.config },
    purchaseCompanyConfig: { findUnique: h.purchasing },
    company: { findUnique: async () => ({ company: 'TEST CO' }) },
  },
}));

import { mergeRecipients, sendInvoiceEmail } from './accountingEmail';

const draft = {
  DocEntry: 10,
  NumAtCard: 'FE-1',
  CardName: 'Supplier <b>',
  DocTotal: 1190,
  DocTotalSys: 0.3,
  DocumentLines: [{ ItemCode: 'A1', ItemDescription: 'Paper', Quantity: 2, Price: 500, LineTotal: 1000 }],
};
const created = { kind: 'created-without-order', comment: 'office' } as const;
const authorized = { kind: 'authorized', person: 'Ana', comment: '' } as const;
const rejected = { kind: 'rejected', person: 'Ana', comment: 'no support' } as const;

beforeEach(() => {
  Object.values(h).forEach((f) => f.mockReset());
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  h.config.mockResolvedValue({ active: true, accounting_emails: 'acc@test.local' });
  h.purchasing.mockResolvedValue({ compras_emails: 'buy@test.local, ACC@test.local' });
});

describe('emails to Accounting', () => {
  it('sends nothing while the company is off, not even to Purchasing', async () => {
    for (const config of [null, { active: false, accounting_emails: 'acc@test.local' }, { active: true, accounting_emails: ' ' }]) {
      h.config.mockResolvedValue(config);
      expect(await sendInvoiceEmail(1, draft, created)).toBe(false);
    }
    expect(h.send).not.toHaveBeenCalled();
  });

  it('an invoice without order goes to Accounting and Purchasing, once per address', async () => {
    expect(await sendInvoiceEmail(1, draft, created)).toBe(true);
    const message = h.send.mock.calls[0][0];
    expect(message.userEmail).toBe('acc@test.local,buy@test.local');
    expect(message.title).toBe('TEST CO: se creó una factura sin orden de compra ⚠️ FE-1 de Supplier b (borrador 10) - office');
    expect(message.table.map((row: object) => Object.values(row))).toEqual([['A1', 'Paper', '2', '500', '1.000']]);
    expect(message.outro).toContain('Total USD: 0,3');
  });

  it('the decision goes only to Accounting, with the person and the reason', async () => {
    await sendInvoiceEmail(1, draft, authorized);
    await sendInvoiceEmail(1, draft, rejected);
    expect(h.send.mock.calls.map((c) => c[0].userEmail)).toEqual(['acc@test.local', 'acc@test.local']);
    expect(h.send.mock.calls[0][0].title).toMatch(/se autorizó la factura .* autorizada por Ana$/);
    expect(h.send.mock.calls[1][0].title).toContain('decidido por Ana - motivo: no support');
    expect(h.purchasing).not.toHaveBeenCalled();
  });

  it('a failure of the table or of the mail service never reaches the invoice', async () => {
    h.send.mockRejectedValueOnce(new Error('mail'));
    expect(await sendInvoiceEmail(1, draft, authorized)).toBe(false);
    h.config.mockRejectedValueOnce(new Error('Invalid object name'));
    expect(await sendInvoiceEmail(1, draft, authorized)).toBe(false);
  });

  it('accepts commas and semicolons', () => {
    expect(mergeRecipients('a@x.co; b@x.co', null, 'A@x.co,,nothing')).toEqual(['a@x.co', 'b@x.co']);
  });
});
