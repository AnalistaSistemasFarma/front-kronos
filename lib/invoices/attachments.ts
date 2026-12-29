import 'server-only';
import { randomUUID } from 'crypto';
import { mimeFor, uniqueSapFilename } from '../purchases/attachments';
import { sapGet, sapGetBinary, sapUploadFiles, SapError, type SapSession } from '../sap/serviceLayer';
import { attachmentName } from './access';
import { orderLinesOfDraft, type DraftOrderLine } from './orderQuantity';

export interface InvoiceFile {
  line: number;
  name: string;
  date: unknown;
}

export interface OrderFiles {
  orderDocEntry: number;
  orderDocNum: number | null;
  files: InvoiceFile[];
}

type Draft = Record<string, unknown>;
type AttachmentLine = Record<string, unknown>;

/**
 * Uploads the PDFs of the invoice to SAP as a NEW attachment. An invoice never uses the attachment of its order: SAP
 * can remove an attachment together with the draft that points to it, and the order would lose its files.
 * Null when SAP refuses it: the invoice goes on with the PDF of OneDrive.
 */
export async function uploadInvoiceAttachment(sap: SapSession, files: File[]): Promise<number | null> {
  try {
    const uniqueId = randomUUID().slice(0, 8);
    const parts = await Promise.all(
      files.map(async (f) => ({
        filename: uniqueSapFilename(f.name, uniqueId),
        contentType: 'application/pdf',
        data: Buffer.from(await f.arrayBuffer()),
      }))
    );
    const created = await sapUploadFiles<{ AbsoluteEntry: number }>(sap, 'Attachments2', parts, 'POST');
    return Number(created?.AbsoluteEntry) > 0 ? Number(created?.AbsoluteEntry) : null;
  } catch (error) {
    console.warn('Invoices: SAP refused the invoice attachments; the draft goes without AttachmentEntry.', error);
    return null;
  }
}

export async function attachmentLines(sap: SapSession, entry: number): Promise<AttachmentLine[]> {
  const attachment = await sapGet<{ Attachments2_Lines?: AttachmentLine[] }>(sap, `Attachments2(${entry})`);
  return attachment.Attachments2_Lines ?? [];
}

export const toInvoiceFiles = (lines: AttachmentLine[]): InvoiceFile[] =>
  lines.map((l) => ({ line: Number(l.LineNum), name: attachmentName(l), date: l.AttachmentDate ?? null }));

const baseOrders = (draft: Draft) => [...orderLinesOfDraft(draft.DocumentLines as DraftOrderLine[] | undefined).keys()];

const readOrder = (sap: SapSession, docEntry: number) =>
  sapGet<{ DocNum?: number; AttachmentEntry?: number | null }>(sap, `PurchaseOrders(${docEntry})?$select=DocNum,AttachmentEntry`);

/** Files of the orders of an invoice. Invoices that still share the attachment of the order do not repeat it. */
export async function orderFiles(sap: SapSession, draft: Draft): Promise<OrderFiles[]> {
  const found = await Promise.all(
    baseOrders(draft).map(async (orderDocEntry) => {
      try {
        const order = await readOrder(sap, orderDocEntry);
        const entry = Number(order.AttachmentEntry) || null;
        if (!entry || entry === Number(draft.AttachmentEntry)) return null;
        return { orderDocEntry, orderDocNum: order.DocNum ?? null, files: toInvoiceFiles(await attachmentLines(sap, entry)) };
      } catch (error) {
        console.warn(`Invoices: cannot read the attachments of order ${orderDocEntry}.`, error instanceof SapError ? error.friendly : error);
        return null;
      }
    })
  );
  return found.filter((o): o is OrderFiles => o != null && o.files.length > 0);
}

/**
 * One file of the invoice, or of one of ITS orders when `order` is given. The caller has checked the access to the
 * invoice. Null when it does not exist.
 */
export async function invoiceFile(
  sap: SapSession,
  draft: Draft,
  { line, order }: { line: number; order: number | null }
): Promise<{ name: string; type: string; data: Buffer } | null> {
  if (order != null && !baseOrders(draft).includes(order)) return null;
  const entry = Number((order != null ? await readOrder(sap, order) : draft).AttachmentEntry) || null;
  if (!entry) return null;
  const target = (await attachmentLines(sap, entry)).find((l) => Number(l.LineNum) === line);
  if (!target) return null;
  const name = attachmentName(target);
  const file = await sapGetBinary(sap, `Attachments2(${entry})/$value?filename='${encodeURIComponent(name.replace(/'/g, "''"))}'`);
  const type = mimeFor(name);
  return { name, type: type !== 'application/octet-stream' ? type : file.contentType, data: file.data };
}

export function invoiceFileResponse(file: { name: string; type: string; data: Buffer }, download: boolean): Response {
  return new Response(new Uint8Array(file.data), {
    headers: {
      'Content-Type': file.type,
      'Content-Disposition': `${download ? 'attachment' : 'inline'}; filename*=UTF-8''${encodeURIComponent(file.name)}`,
      'Cache-Control': 'private, no-store',
    },
  });
}
