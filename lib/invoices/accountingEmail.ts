import 'server-only';
import { sendServerMessage, type EmailTableRow } from '../email/sendServerMessage';
import { fireAndForgetNotification } from '../notificationEvents';
import { prisma } from '../prisma';

/** The three moments when SAPSEND writes to Accounting. An invoice with order, or one sent again, sends nothing. */
export type InvoiceEmailEvent =
  | { kind: 'created-without-order'; comment: string }
  | { kind: 'authorized'; person: string; comment: string }
  | { kind: 'rejected'; person: string; comment: string };

export type InvoiceEmailDraft = Record<string, unknown> & { DocEntry?: unknown };

const clean = (value: unknown) => String(value ?? '').replace(/[<>\s]+/g, ' ').trim();
const amount = (value: unknown) => {
  const n = Number(value ?? 0);
  return Number.isFinite(n) ? n.toLocaleString('es-CO', { maximumFractionDigits: 2 }) : '';
};

/** Unique addresses of several comma or semicolon separated lists. */
export function mergeRecipients(...lists: (string | null | undefined)[]): string[] {
  const all = lists.flatMap((list) => (list ?? '').split(/[,;]/)).map((email) => email.trim().toLowerCase());
  return [...new Set(all.filter((email) => email.includes('@')))];
}

export function invoiceEmailTitle(event: InvoiceEmailEvent, draft: InvoiceEmailDraft, company: string): string {
  const invoice = `${clean(draft.NumAtCard)} de ${clean(draft.CardName ?? draft.CardCode)} (borrador ${clean(draft.DocEntry)})`;
  const comment = clean(event.comment);
  switch (event.kind) {
    case 'created-without-order':
      return `${company}: se creó una factura sin orden de compra ⚠️ ${invoice}${comment ? ` - ${comment}` : ''}`;
    case 'authorized':
      return `${company}: se autorizó la factura ✅ ${invoice} - autorizada por ${clean(event.person)}${comment ? ` - comentario: ${comment}` : ''}`;
    case 'rejected':
      return `${company}: no se autorizó la factura ❌ ${invoice} - decidido por ${clean(event.person)} - motivo: ${comment}`;
  }
}

/** Column titles of the email, same as SAPSEND. */
const COLUMNS: [string, (line: Record<string, unknown>) => string][] = [
  ['Artículo', (line) => clean(line.ItemCode)],
  ['Descripción', (line) => clean(line.ItemDescription)],
  ['Cantidad', (line) => amount(line.Quantity)],
  ['Precio', (line) => amount(line.Price ?? line.UnitPrice)],
  ['Total', (line) => amount(line.LineTotal)],
];

export function invoiceEmailTable(draft: InvoiceEmailDraft): EmailTableRow[] {
  const lines = Array.isArray(draft.DocumentLines) ? (draft.DocumentLines as Record<string, unknown>[]) : [];
  return lines.map((line) => Object.fromEntries(COLUMNS.map(([title, value]) => [title, value(line)])));
}

/** Empty while the company is off or has no Accounting address: then nobody gets an email, Purchasing included. */
async function recipients(companyId: number, withPurchasing: boolean): Promise<string[]> {
  const config = await prisma.supplierInvoiceEmailConfig.findUnique({ where: { company_id: companyId } });
  const accounting = config?.active ? mergeRecipients(config.accounting_emails) : [];
  if (accounting.length === 0 || !withPurchasing) return accounting;
  const purchasing = await prisma.purchaseCompanyConfig.findUnique({
    where: { id_company: companyId },
    select: { compras_emails: true },
  });
  return mergeRecipients(accounting.join(','), purchasing?.compras_emails);
}

export async function sendInvoiceEmail(companyId: number, draft: InvoiceEmailDraft, event: InvoiceEmailEvent): Promise<boolean> {
  try {
    const to = await recipients(companyId, event.kind === 'created-without-order');
    if (to.length === 0) return false;
    const company = await prisma.company.findUnique({ where: { id_company: companyId }, select: { company: true } });
    await sendServerMessage({
      userEmail: to.join(','),
      title: invoiceEmailTitle(event, draft, clean(company?.company)),
      table: invoiceEmailTable(draft),
      outro: `Total COP: ${amount(draft.DocTotal)} Total USD: ${amount(draft.DocTotalSys)}`,
    });
    return true;
  } catch (error) {
    // The invoice is already saved in SAP: a failed email never undoes nor stops it.
    console.error(`Invoices: the email of draft ${clean(draft.DocEntry)} (company ${companyId}, ${event.kind}) was not sent.`, error);
    return false;
  }
}

/** Does not make the person wait. */
export function emailAccounting(companyId: number, draft: InvoiceEmailDraft, event: InvoiceEmailEvent): void {
  fireAndForgetNotification(sendInvoiceEmail(companyId, draft, event));
}
