import { isOpenDocument, normalizeInvoiceNumber } from './duplicates';

/*
 * Quantity of a purchase order line that may still be invoiced.
 * SAP lowers RemainingOpenQuantity only when the firm invoice is posted, not for drafts. So the open
 * invoice drafts of the line (LA waiting for authorization, A authorized and waiting to be posted) are
 * subtracted here, but only drafts created in SynerLink (supplier_invoice_draft): old SAPSEND drafts are
 * often left open after their invoice was posted by other means, and would block the order for nothing.
 * They still count for the duplicate invoice number check.
 * A draft whose firm invoice already exists is not subtracted, even if it is still open (SAP already
 * lowered RemainingOpenQuantity): it is recognized by supplier and invoice number among the firm
 * invoices of the order that are not cancelled.
 */

export interface OrderDraftHeader {
  DocEntry: number;
  DocNum?: number;
  CardCode?: string;
  CardName?: string;
  NumAtCard?: string | null;
  U_SEND_UserName?: string | null;
  U_SEND_State?: string | null;
  DocumentStatus?: string | null;
  DocDate?: string | null;
  CreationDate?: string | null;
  Comments?: string | null;
  DocTotal?: number | null;
  DocCurrency?: string | null;
}

/** One line of an invoice draft based on the order. */
export interface OrderDraftLine {
  draft: OrderDraftHeader;
  baseLine: number;
  quantity: number;
}

export interface FirmInvoiceRef {
  CardCode?: string | null;
  NumAtCard?: string | null;
}

export interface OrderDrafts {
  /** Invoice drafts of the order, one per draft, newest first. */
  drafts: OrderDraftHeader[];
  lines: OrderDraftLine[];
  /** Firm invoices of the order with CancelStatus csNo. */
  firmInvoices: FirmInvoiceRef[];
  /** DocEntry of the drafts created in SynerLink: the only ones that hold quantity. */
  synerlinkDrafts: number[];
}

const PENDING_STATES = new Set(['LA', 'A']);

const round = (n: number) => Math.round(n * 1e6) / 1e6;

/**
 * Quantity per order line (BaseLine) in open SynerLink drafts in LA or A whose firm invoice does not exist yet.
 */
export function pendingByLine({
  lines,
  firmInvoices,
  synerlinkDrafts,
}: Pick<OrderDrafts, 'lines' | 'firmInvoices' | 'synerlinkDrafts'>): Map<number, number> {
  const counted = new Set(synerlinkDrafts);
  const posted = new Set(
    firmInvoices
      .filter((i) => normalizeInvoiceNumber(i.NumAtCard))
      .map(
        (i) =>
          `${String(i.CardCode ?? '')
            .trim()
            .toUpperCase()}|${normalizeInvoiceNumber(i.NumAtCard)}`
      )
  );
  const pending = new Map<number, number>();
  for (const { draft, baseLine, quantity } of lines) {
    if (!counted.has(draft.DocEntry)) continue;
    if (!isOpenDocument(draft.DocumentStatus)) continue;
    if (!PENDING_STATES.has(String(draft.U_SEND_State ?? ''))) continue;
    const number = normalizeInvoiceNumber(draft.NumAtCard);
    if (
      number &&
      posted.has(
        `${String(draft.CardCode ?? '')
          .trim()
          .toUpperCase()}|${number}`
      )
    )
      continue;
    pending.set(baseLine, round((pending.get(baseLine) ?? 0) + (Number(quantity) || 0)));
  }
  return pending;
}

export function availableQuantity(remaining: number, pending: number): number {
  return Math.max(0, round((Number(remaining) || 0) - (Number(pending) || 0)));
}

const formatQuantity = (n: number) => n.toLocaleString('es-CO', { maximumFractionDigits: 6 });

/** Error for a requested quantity above what may still be invoiced; null when it fits. */
export function quantityError(lineNum: number, remaining: number, pending: number, requested: number): string | null {
  const max = availableQuantity(remaining, pending);
  if (requested <= max + 1e-9) return null;
  return `La línea ${lineNum + 1} tiene ${formatQuantity(remaining)} pendientes y ${formatQuantity(pending)} en facturas por autorizar o causar. Puede facturar máximo ${formatQuantity(max)}.`;
}

export const QUANTITY_CHECK_ERROR = 'No se pudo verificar la cantidad disponible de la orden. No se creó nada.';

export interface DraftOrderLine {
  BaseType?: number | null;
  BaseEntry?: number | null;
  BaseLine?: number | null;
  Quantity?: number | null;
}

const PURCHASE_ORDER_OBJECT = 22;

/** Quantity of an invoice draft per order (DocEntry) and order line. */
export function orderLinesOfDraft(lines: DraftOrderLine[] | undefined): Map<number, Map<number, number>> {
  const byOrder = new Map<number, Map<number, number>>();
  for (const line of lines ?? []) {
    if (Number(line.BaseType) !== PURCHASE_ORDER_OBJECT || !(Number(line.BaseEntry) > 0) || line.BaseLine == null) continue;
    const quantities = byOrder.get(Number(line.BaseEntry)) ?? new Map<number, number>();
    const base = Number(line.BaseLine);
    quantities.set(base, round((quantities.get(base) ?? 0) + (Number(line.Quantity) || 0)));
    byOrder.set(Number(line.BaseEntry), quantities);
  }
  return byOrder;
}

/** Error when the order no longer has the quantity of a draft that is sent again (a draft in NAD holds nothing). */
export function draftQuantityError(
  quantities: Map<number, number>,
  orderLines: { LineNum: number; RemainingOpenQuantity?: number }[],
  orderDrafts: Pick<OrderDrafts, 'lines' | 'firmInvoices' | 'synerlinkDrafts'>
): string | null {
  const pending = pendingByLine(orderDrafts);
  const remaining = new Map(orderLines.map((l) => [Number(l.LineNum), Number(l.RemainingOpenQuantity ?? 0)]));
  for (const [line, quantity] of quantities) {
    if (!remaining.has(line)) return `La línea ${line + 1} ya no existe en la orden.`;
    const error = quantityError(line, remaining.get(line)!, pending.get(line) ?? 0, quantity);
    if (error) return error;
  }
  return null;
}
