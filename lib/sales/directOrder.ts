/**
 * Direct sales orders: flows where the request creates the sales ORDER straight away (the
 * draft lines have no base quotation, e.g. the direct order process). For those requests the
 * relation map starts at the order: order -> deliveries -> invoices.
 * PURE: no SAP or database access.
 */

import { quotationOf, type DocKind, type RelDoc } from './relations';

/** Message when the user cannot see the sales documents of a request (offer or order). */
export const NO_SALE_ACCESS_MESSAGE = 'No tiene permiso para ver los documentos de venta de esta solicitud';

/** Full relation map of an offer: quotation -> draft -> order -> deliveries -> invoices. */
export const OFFER_COLUMNS: DocKind[] = ['quotation', 'draft', 'order', 'delivery', 'invoice'];
/** Relation map of a direct order: it starts at the order. */
export const ORDER_COLUMNS: DocKind[] = ['order', 'delivery', 'invoice'];

/** True when the draft is a sales order draft with no quotation behind it. */
export function isDirectOrderDraft(draft: { DocObjectCode?: unknown; DocumentLines?: Record<string, unknown>[] }): boolean {
  const code = String(draft.DocObjectCode ?? '');
  const isOrderDraft = code === 'oOrders' || code === '17';
  return isOrderDraft && quotationOf(draft) == null;
}

/**
 * Columns of the relation map. A direct order starts at the order once it exists in SAP;
 * before that (pending or failed flow) the draft is the only document, so it is kept.
 */
export function relationColumns(directOrder: boolean, relations: Pick<RelDoc, 'kind'>[]): DocKind[] {
  if (!directOrder) return OFFER_COLUMNS;
  return relations.some((d) => d.kind === 'order') ? ORDER_COLUMNS : ['draft', ...ORDER_COLUMNS];
}

/** Card title: offers show the draft number; direct orders show the SAP order number. */
export function saleTitle(directOrder: boolean, draftNumber: string, orderDocNum: number | null): string {
  if (directOrder) return orderDocNum != null ? `Pedido de venta en SAP · pedido #${orderDocNum}` : `Pedido de venta en SAP · borrador #${draftNumber}`;
  return `Oferta de venta en SAP · borrador #${draftNumber}`;
}
