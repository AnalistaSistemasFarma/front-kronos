import { odataString } from '../purchases/drafts';
import { parseOrderMarker } from './publish';
import { brandName } from '../brand/config';

/**
 * Panel de pedidos de venta en firme (Orders de SAP), como «Órdenes de Venta» de SAPSEND
 * (app/process/sells/page.jsx): búsqueda por número, cliente/NIT u OC del cliente, rango de
 * fechas, estado y origen, paginado. PURO: arma la ruta OData y proyecta filas.
 */

export type OrderStatus = 'todos' | 'abiertos' | 'cerrados' | 'cancelados';
export type OrderOrigin = 'todos' | 'synerlink';
export const ORDERS_PAGE = 50;

export interface OrderFilters {
  q?: string;
  desde?: string;
  hasta?: string;
  estado?: OrderStatus;
  origen?: OrderOrigin;
  page?: number;
}

const isDate = (v?: string) => Boolean(v && /^\d{4}-\d{2}-\d{2}$/.test(v));

/**
 * SAPSEND fields of the order header used by the board. Not every database has all of them (OLP production has
 * U_SEND_UserName but not U_SEND_TraCreatedBy): the route selects only the existing ones (see sendFields.ts).
 */
export const ORDER_SEND_FIELDS = ['U_SEND_InterComments', 'U_SEND_TraCreatedBy', 'U_SEND_UserName', 'U_SEND_State', 'U_SEND_SolCom'] as const;

export function ordersPath(f: OrderFilters, sendFields: readonly string[] = ORDER_SEND_FIELDS): string {
  const parts: string[] = [];
  const q = (f.q ?? '').trim();
  if (q) {
    const t = odataString(q);
    const num = /^\d{1,9}$/.test(q) ? ` or DocNum eq ${Number(q)}` : '';
    parts.push(`(contains(CardCode,${t}) or contains(CardName,${t}) or contains(NumAtCard,${t})${num})`);
  }
  if (isDate(f.desde)) parts.push(`DocDate ge '${f.desde}'`);
  if (isDate(f.hasta)) parts.push(`DocDate le '${f.hasta}'`);
  if (f.estado === 'abiertos') parts.push("DocumentStatus eq 'bost_Open'");
  if (f.estado === 'cerrados') parts.push("DocumentStatus eq 'bost_Close' and Cancelled eq 'tNO'");
  if (f.estado === 'cancelados') parts.push("Cancelled eq 'tYES'");
  if (f.origen === 'synerlink' && sendFields.includes('U_SEND_SolCom')) parts.push("startswith(U_SEND_SolCom,'V')");
  const skip = Math.max(0, Math.trunc(f.page ?? 0)) * ORDERS_PAGE;
  const filter = parts.length ? `&$filter=${parts.join(' and ')}` : '';
  const select = ['DocEntry', 'DocNum', 'DocDate', 'DocDueDate', 'CardCode', 'CardName', 'NumAtCard', 'ShipToCode', 'DocTotal', 'VatSum', 'DocCurrency', 'DocumentStatus', 'Cancelled', 'Comments', ...sendFields, 'SalesPersonCode'];
  return `Orders?$select=${select.join(',')}${filter}&$orderby=DocEntry desc&$top=${ORDERS_PAGE}&$skip=${skip}`;
}

export interface OrderRow {
  docEntry: number;
  docNum: number;
  docDate: string;
  dueDate: string;
  cardCode: string;
  cardName: string;
  numAtCard: string;
  shipTo: string;
  total: number;
  vat: number;
  currency: string;
  status: 'Abierto' | 'Cerrado' | 'Cancelado';
  comments: string;
  /** Internal comment for the warehouse (U_SEND_InterComments). */
  interComments: string;
  /** Who created it (U_SEND_TraCreatedBy trace, as in SAPSEND). */
  createdBy: string;
  /** Borrador de SynerLink del que salió (marca U_SEND_SolCom = 'V<borrador>'). */
  draftDocEntry: number | null;
  sendState: string | null;
}

const s = (v: unknown) => (v == null ? '' : String(v));

/** «2026-11-05 10:20 | Oferta creada por Ana Pérez» -> «Ana Pérez»; other traces are returned as they are. PURE. */
export function createdByOf(trace: unknown): string {
  const t = s(trace).trim();
  const lower = t.toLowerCase();
  const at = Math.max(lower.lastIndexOf('creada por '), lower.lastIndexOf('creado por '));
  if (at < 0) return t;
  let name = t.slice(at + 'creada por '.length).replace('✅', '').trim();
  if (name.toLowerCase().endsWith(' en synerlink')) name = name.slice(0, -' en synerlink'.length);
  return name.trim();
}

export function toOrderRow(r: Record<string, unknown>): OrderRow {
  const cancelled = s(r.Cancelled) === 'tYES';
  return {
    docEntry: Number(r.DocEntry),
    docNum: Number(r.DocNum),
    docDate: s(r.DocDate).slice(0, 10),
    dueDate: s(r.DocDueDate).slice(0, 10),
    cardCode: s(r.CardCode),
    cardName: s(r.CardName),
    numAtCard: s(r.NumAtCard),
    shipTo: s(r.ShipToCode),
    total: Number(r.DocTotal ?? 0),
    vat: Number(r.VatSum ?? 0),
    currency: s(r.DocCurrency),
    status: cancelled ? 'Cancelado' : s(r.DocumentStatus) === 'bost_Open' ? 'Abierto' : 'Cerrado',
    comments: s(r.Comments),
    interComments: s(r.U_SEND_InterComments),
    createdBy: createdByOf(r.U_SEND_TraCreatedBy) || s(r.U_SEND_UserName),
    draftDocEntry: parseOrderMarker(r.U_SEND_SolCom),
    sendState: r.U_SEND_State == null ? null : s(r.U_SEND_State),
  };
}

/** Logistics block of the order view (SAPSEND ModalViewSalesOrder: destination, city, country, zip, package notes). PURE. */
export function orderLogistics(o: Record<string, unknown>) {
  const ext = (o.AddressExtension ?? {}) as Record<string, unknown>;
  return {
    destination: s(o.Address2 || o.Address),
    city: s(ext.ShipToCity),
    country: s(ext.ShipToCountry),
    zipCode: s(ext.ShipToZipCode),
    pickRemark: s(o.PickRemark),
  };
}

/** Order line of the order view: requested quantity (U_HBT_Cantidad), quantity in the order, open quantity. PURE. */
export function toOrderLine(l: Record<string, unknown>) {
  const requested = l.U_HBT_Cantidad == null || l.U_HBT_Cantidad === '' ? null : Number(l.U_HBT_Cantidad);
  return {
    itemCode: s(l.ItemCode),
    description: s(l.ItemDescription),
    warehouse: s(l.WarehouseCode),
    requested: Number.isFinite(requested) ? requested : null,
    quantity: Number(l.Quantity ?? 0),
    open: Number(l.RemainingOpenQuantity ?? 0),
    currency: s(l.Currency),
    price: Number(l.UnitPrice ?? l.Price ?? 0),
    total: Number(l.LineTotal ?? 0),
    status: s(l.LineStatus) === 'bost_Open' ? 'Abierta' : 'Cerrada',
  };
}

/** Max length of the SAP field that keeps the close reason (U_SEND_Transability). */
export const CLOSE_TRACE_MAX = 254;

/** Close reason as SAPSEND writes it: «Name: comment», trimmed to the SAP field size. PURE. */
export function closeTrace(name: string, comment: string): string {
  return `${name.trim() || brandName()}: ${comment.replace(/\s+/g, ' ').trim()}`.slice(0, CLOSE_TRACE_MAX);
}

/** An order can be closed while it is open and not cancelled. PURE. */
export function canCloseOrder(o: Record<string, unknown>): boolean {
  return s(o.DocumentStatus) === 'bost_Open' && s(o.Cancelled) !== 'tYES';
}
