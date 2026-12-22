/** Columns of dbo.purchase_cycle_chain: name of the stored row (./purchase-cycle.ts chainRows), SQL column and type. */
export interface ChainColumn {
  name: string;
  column: string;
  type: string;
}

const snake = (name: string) => name.replace(/([a-z])([A-Z])/g, '$1_$2').toLowerCase();
const of = (type: string, names: readonly string[]): ChainColumn[] => names.map((name) => ({ name, column: snake(name), type }));
const span = (name: string) => [...of('DECIMAL(10,2)', [`${name}Hours`]), ...of('INT', [`${name}Days`])];

export const CHAIN_COLUMNS: readonly ChainColumn[] = [
  ...of('VARCHAR(90)', ['ChainKey']),
  ...of('DATE', ['ChainDate']),
  ...of('NVARCHAR(200)', ['ChainLabel']),
  ...of('NVARCHAR(40)', ['CurrentStep', 'Origin']),
  ...of('NVARCHAR(120)', ['Requester', 'Buyer', 'OrderApprover', 'InvoiceApprover']),
  ...of('NVARCHAR(200)', ['Supplier']),
  ...of('NVARCHAR(150)', ['RequestLabel', 'OrderLabel', 'ReceiptLabel', 'InvoiceLabel', 'CreditNoteLabel', 'PaymentLabel']),
  ...of('VARCHAR(16)', ['RequestCreatedAt', 'RequestAuthorizedAt', 'OrderCreatedAt', 'OrderAuthorizedAt', 'ReceivedAt', 'InvoiceCreatedAt', 'InvoiceAuthorizedAt', 'InvoicePostedAt', 'CreditNoteAt', 'PaidAt']),
  ...of('VARCHAR(30)', ['RequestKey', 'OrderKey', 'InvoiceKey', 'ReceivedOrderKey', 'PaidInvoiceKey']),
  ...['RequestApproval', 'RequestToOrder', 'OrderApproval', 'OrderToReceipt', 'OrderToInvoice', 'ReceiptToInvoice', 'InvoiceApproval', 'InvoicePosting', 'FullCycle'].flatMap(span),
  ...of('INT', ['PostingToPaymentDays', 'RequestToPaymentDays']),
];
