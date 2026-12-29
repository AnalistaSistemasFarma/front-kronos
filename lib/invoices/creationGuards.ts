import 'server-only';
import { getPool, sql } from '../mssqlPool';
import { prisma } from '../prisma';
import { sapGetAll, SapError, type SapSession } from '../sap/serviceLayer';
import { odataLiteral } from './access';
import {
  longestDigitGroup,
  normalizeInvoiceNumber,
  pickDuplicate,
  type DraftCandidate,
  type DuplicateInvoice,
  type InvoiceCandidate,
} from './duplicates';
import type { FirmInvoiceRef, OrderDraftHeader, OrderDraftLine, OrderDrafts } from './orderQuantity';

const PURCHASE_ORDER_OBJECT = 22;
const READ_CAP = 5000;

/** Says why, so the person or support can act: SAP's own message, or that there was no answer. */
export function duplicateCheckMessage(reason: string): string {
  const clean = reason.replace(/\s+/g, ' ').trim().replace(/\.$/, '').slice(0, 300);
  return `No se pudo verificar si la factura ya existe. Causa: ${clean}. No se creó nada.`;
}

export class DuplicateCheckError extends Error {}

const CHECK_CAP = 5000;

export async function findDuplicateInvoice(
  sap: SapSession,
  cardCode: string,
  invoiceNumber: string
): Promise<DuplicateInvoice | null> {
  const digits = longestDigitGroup(normalizeInvoiceNumber(invoiceNumber));
  const byNumber = digits ? ` and contains(NumAtCard, '${odataLiteral(digits)}')` : '';
  const card = `CardCode eq '${odataLiteral(cardCode)}'`;
  const draftsPath =
    'Drafts?' +
    new URLSearchParams({
      $select: 'DocEntry,CardCode,NumAtCard,U_SEND_State,DocumentStatus',
      $filter: `DocObjectCode eq 'oPurchaseInvoices' and DocumentStatus eq 'bost_Open' and ${card}${byNumber}`,
    }).toString();
  const invoicesPath =
    'PurchaseInvoices?' +
    new URLSearchParams({
      $select: 'DocEntry,DocNum,CardCode,NumAtCard,CancelStatus,DocumentStatus',
      $filter: `${card} and CancelStatus eq 'csNo'${byNumber}`,
    }).toString();
  let drafts: DraftCandidate[];
  let invoices: InvoiceCandidate[];
  try {
    [drafts, invoices] = await Promise.all([
      sapGetAll<DraftCandidate>(sap, draftsPath, { pageSize: 500, cap: CHECK_CAP }),
      sapGetAll<InvoiceCandidate>(sap, invoicesPath, { pageSize: 500, cap: CHECK_CAP }),
    ]);
  } catch (error) {
    console.error(`Invoices: the duplicate check failed (${sap.companyDB}, supplier ${cardCode}).`, error);
    throw new DuplicateCheckError(
      duplicateCheckMessage(error instanceof SapError ? `SAP respondió «${error.friendly}» (${error.status})` : 'no hubo respuesta de SAP')
    );
  }
  if (drafts.length >= CHECK_CAP || invoices.length >= CHECK_CAP) {
    console.error(`Invoices: the duplicate check reached ${CHECK_CAP} rows for supplier ${cardCode}.`);
    throw new DuplicateCheckError(
      duplicateCheckMessage('el proveedor tiene demasiados documentos con un número parecido; escribe el número completo de la factura')
    );
  }
  return pickDuplicate(drafts, invoices, cardCode, invoiceNumber);
}

export interface InvoiceLockKey {
  name: string;
  waitMs: number;
  busyMessage: string;
}

export const invoiceNumberLock = (companyId: number, cardCode: string, invoiceNumber: string): InvoiceLockKey => ({
  name: `supplier-invoice:${companyId}:${cardCode.trim().toUpperCase()}:${normalizeInvoiceNumber(invoiceNumber)}`,
  waitMs: 0,
  busyMessage: 'Esta factura ya se está creando en otra pestaña o envío. Espera y revisa el tablero.',
});

export const purchaseOrderLock = (companyId: number, orderDocEntry: number): InvoiceLockKey => ({
  name: `supplier-invoice-order:${companyId}:${orderDocEntry}`,
  waitMs: 10_000,
  busyMessage: 'Otra persona está facturando esta orden. Espera un momento e intenta de nuevo.',
});

export class InvoiceLockError extends Error {
  constructor(
    message: string,
    readonly busy: boolean
  ) {
    super(message);
  }
}

const LOCK_UNAVAILABLE =
  'No se pudo reservar la creación de la factura. Intenta de nuevo en un momento. No se creó nada.';

export async function withInvoiceCreationLock<T>(keys: InvoiceLockKey[], fn: () => Promise<T>): Promise<T> {
  let tx: InstanceType<typeof sql.Transaction>;
  try {
    tx = new sql.Transaction(await getPool());
    await tx.begin();
  } catch (error) {
    console.error('Invoices: cannot open the lock transaction.', error);
    throw new InvoiceLockError(LOCK_UNAVAILABLE, false);
  }

  let result: T;
  try {
    for (const key of keys) {
      let code: number;
      try {
        const lock = await new sql.Request(tx)
          .input('resource', sql.NVarChar(255), key.name.slice(0, 255))
          .input('waitMs', sql.Int, key.waitMs).query(`
            DECLARE @r INT;
            EXEC @r = sp_getapplock
              @Resource = @resource,
              @LockMode = N'Exclusive',
              @LockOwner = N'Transaction',
              @LockTimeout = @waitMs;
            SELECT @r AS r;`);
        code = Number(lock.recordset[0]?.r);
      } catch (error) {
        console.error(`Invoices: cannot take the lock ${key.name}.`, error);
        throw new InvoiceLockError(LOCK_UNAVAILABLE, false);
      }
      if (code < 0) throw new InvoiceLockError(code === -1 ? key.busyMessage : LOCK_UNAVAILABLE, code === -1);
    }
    result = await fn();
  } catch (error) {
    try {
      await tx.rollback();
    } catch {
    }
    throw error;
  }

  try {
    await tx.commit();
  } catch (error) {
    console.error('Invoices: the creation lock was not released cleanly; it ends with its connection.', error);
  }
  return result;
}

const DRAFT_SELECT = [
  'DocEntry',
  'DocNum',
  'CardCode',
  'CardName',
  'NumAtCard',
  'U_SEND_UserName',
  'U_SEND_State',
  'DocumentStatus',
  'DocDate',
  'CreationDate',
  'Comments',
  'DocTotal',
  'DocCurrency',
].join(',');

export async function readOrderDrafts(sap: SapSession, companyId: number, orderDocEntry: number): Promise<OrderDrafts> {
  const draftPath = encodeURI(
    `$crossjoin(Drafts,Drafts/DocumentLines)?$expand=Drafts($select=${DRAFT_SELECT}),Drafts/DocumentLines($select=BaseLine,Quantity)` +
      `&$filter=Drafts/DocEntry eq Drafts/DocumentLines/DocEntry and Drafts/DocObjectCode eq 'oPurchaseInvoices'` +
      ` and Drafts/DocumentLines/BaseType eq ${PURCHASE_ORDER_OBJECT} and Drafts/DocumentLines/BaseEntry eq ${orderDocEntry}`
  );
  const invoicePath = encodeURI(
    `$crossjoin(PurchaseInvoices,PurchaseInvoices/DocumentLines)?$expand=PurchaseInvoices($select=DocEntry,CardCode,NumAtCard)` +
      `&$filter=PurchaseInvoices/DocEntry eq PurchaseInvoices/DocumentLines/DocEntry and PurchaseInvoices/CancelStatus eq 'csNo'` +
      ` and PurchaseInvoices/DocumentLines/BaseType eq ${PURCHASE_ORDER_OBJECT} and PurchaseInvoices/DocumentLines/BaseEntry eq ${orderDocEntry}`
  );
  const [draftRows, invoiceRows] = await Promise.all([
    sapGetAll<{ Drafts?: OrderDraftHeader; 'Drafts/DocumentLines'?: { BaseLine?: number; Quantity?: number } }>(
      sap,
      draftPath,
      { pageSize: 500, cap: READ_CAP }
    ),
    sapGetAll<{ PurchaseInvoices?: FirmInvoiceRef & { DocEntry?: number } }>(sap, invoicePath, {
      pageSize: 500,
      cap: READ_CAP,
    }),
  ]);
  if (draftRows.length >= READ_CAP || invoiceRows.length >= READ_CAP) {
    throw new Error(`Order ${orderDocEntry}: more than ${READ_CAP} invoice lines.`);
  }

  const byEntry = new Map<number, OrderDraftHeader>();
  const lines: OrderDraftLine[] = [];
  for (const row of draftRows) {
    const draft = row.Drafts;
    const line = row['Drafts/DocumentLines'];
    if (!draft) continue;
    if (!byEntry.has(draft.DocEntry)) byEntry.set(draft.DocEntry, draft);
    if (line?.BaseLine != null)
      lines.push({ draft, baseLine: Number(line.BaseLine), quantity: Number(line.Quantity) || 0 });
  }
  const firm = new Map<number, FirmInvoiceRef>();
  for (const row of invoiceRows) {
    const invoice = row.PurchaseInvoices;
    if (invoice?.DocEntry != null && !firm.has(invoice.DocEntry)) firm.set(invoice.DocEntry, invoice);
  }
  const draftEntries = [...byEntry.keys()];
  const synerlinkDrafts = draftEntries.length
    ? (
        await prisma.supplierInvoiceDraft.findMany({
          where: { company_id: companyId, draft_doc_entry: { in: draftEntries } },
          select: { draft_doc_entry: true },
        })
      ).map((r) => r.draft_doc_entry)
    : [];
  return {
    drafts: [...byEntry.values()].sort((a, b) => b.DocEntry - a.DocEntry),
    lines,
    firmInvoices: [...firm.values()],
    synerlinkDrafts,
  };
}
