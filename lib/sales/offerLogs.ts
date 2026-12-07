import { odataString } from '../purchases/drafts';
import { createdByOf } from './orders';
import { STATE_LABELS } from './states';

/**
 * «Logs Proceso Ventas» board (SAPSEND app/process/sells/logsells): sales offers (Drafts oOrders) with the trace of
 * each stage (draft, prices, commercial and administrative credit) and how they ended (order created or cancelled).
 * PURE: builds the OData path and projects rows. Unlike SAPSEND it does not filter UserSign 50 (that user does not
 * exist in every company) and only selects the U_SEND_* fields the database has (see sendFields.ts).
 */

export const LOGS_PAGE = 50;

/** SAPSEND trace fields of the offer draft, in timeline order. */
export const TRACE_FIELDS = [
  'U_SEND_TraCreatedBy', 'U_SEND_UserName',
  'U_SEND_TraStateB', 'U_SEND_TraStateBTime',
  'U_SEND_TraStateAC', 'U_SEND_TraAproAC',
  'U_SEND_TraStateAP', 'U_SEND_TraStateAPTime', 'U_SEND_TraDenAP', 'U_SEND_TraCorP', 'U_SEND_TraAproAP',
  'U_SEND_TraStateAE', 'U_SEND_TraStateAETime', 'U_SEND_TraDenAE', 'U_SEND_TraAproAE',
  'U_SEND_TraStateAEDA', 'U_SEND_TraStateAEDATime', 'U_SEND_TraDenAEDA', 'U_SEND_TraAproAEDA',
  'U_SEND_TraOrdCre', 'U_SEND_TraOrdCan', 'U_SEND_CanOfe',
] as const;

/** Header fields of the board (U_SEND_* only when the database has them). */
export const LOG_ROW_FIELDS = ['U_SEND_State', ...TRACE_FIELDS, 'U_SEND_InterComments'] as const;

export type LogStatusFilter = 'abiertas' | 'todas' | 'cerradas' | 'B' | 'AP' | 'NAP' | 'AE' | 'AEDA' | 'NADC' | 'NADA';
/** States of the status filter, as SAPSEND (plus NAP). */
export const LOG_STATES = ['B', 'AP', 'NAP', 'AE', 'AEDA', 'NADC', 'NADA'] as const;

export interface LogFilters {
  q?: string;
  from?: string;
  to?: string;
  status?: LogStatusFilter;
  page?: number;
}

const isDate = (v?: string) => Boolean(v && /^\d{4}-\d{2}-\d{2}$/.test(v));

/** OData filter of the board (without $select). PURE. */
export function logsFilter(f: LogFilters): string {
  const parts = ["DocObjectCode eq 'oOrders'"];
  const q = (f.q ?? '').trim();
  if (q) {
    const t = odataString(q);
    const num = /^\d{1,9}$/.test(q) ? ` or DocNum eq ${Number(q)}` : '';
    parts.push(`(contains(CardCode,${t}) or contains(CardName,${t}) or contains(NumAtCard,${t})${num})`);
  }
  if (isDate(f.from)) parts.push(`DocDate ge '${f.from}'`);
  if (isDate(f.to)) parts.push(`DocDate le '${f.to}'`);
  const st = f.status ?? 'abiertas';
  if (st === 'abiertas') parts.push("DocumentStatus eq 'bost_Open'");
  else if (st === 'cerradas') parts.push("DocumentStatus eq 'bost_Close'");
  else if ((LOG_STATES as readonly string[]).includes(st)) parts.push(`DocumentStatus eq 'bost_Open' and U_SEND_State eq '${st}'`);
  return parts.join(' and ');
}

/** Board path: header fields + the existing U_SEND_* fields. PURE. */
export function logsPath(f: LogFilters, sendFields: string[]): string {
  const select = ['DocEntry', 'DocNum', 'DocDate', 'DocDueDate', 'CardCode', 'CardName', 'NumAtCard', 'DocTotal', 'DocCurrency', 'DocumentStatus', ...sendFields];
  const skip = Math.max(0, Math.trunc(f.page ?? 0)) * LOGS_PAGE;
  return `Drafts?$select=${select.join(',')}&$filter=${logsFilter(f)}&$orderby=DocEntry desc&$top=${LOGS_PAGE}&$skip=${skip}`;
}

/** SAPSEND cancel reasons (U_SEND_CanOfe). */
export const CANCEL_REASON_LABELS: Record<string, string> = {
  CCP: 'Cliente canceló el pedido',
  ECNA: 'El extracupo del cliente no está autorizado',
  EPNA: 'El precio de un artículo no está autorizado',
  LCNCB: 'La cantidad no coincide con el embalaje',
  NADP: 'No autoriza el despacho pendiente',
  CV: 'Cartera vencida',
  AOPC: 'Ajuste de la orden por parte del cliente',
  O: 'Otro',
};

const s = (v: unknown) => (v == null ? '' : String(v).trim());
const yes = (v: unknown) => s(v).toUpperCase() === 'SI';
/** SAPSEND writes «false» in some trace fields when there is nothing to show. */
const text = (v: unknown) => (s(v) === 'false' ? '' : s(v));

export interface LogRow {
  docEntry: number;
  docNum: number;
  docDate: string;
  dueDate: string;
  cardCode: string;
  cardName: string;
  numAtCard: string;
  total: number;
  currency: string;
  open: boolean;
  state: string | null;
  stateLabel: string;
  createdBy: string;
  /** Stages the offer went through (SAPSEND «SI ✅» / «NO REQUIERE»). */
  steps: { draft: boolean; quantities: boolean; prices: boolean; commercial: boolean; administrative: boolean };
  orderCreated: string;
  cancelled: string;
  cancelReason: string;
}

export function toLogRow(r: Record<string, unknown>): LogRow {
  const state = s(r.U_SEND_State) || null;
  const reason = s(r.U_SEND_CanOfe);
  return {
    docEntry: Number(r.DocEntry),
    docNum: Number(r.DocNum ?? r.DocEntry),
    docDate: s(r.DocDate).slice(0, 10),
    dueDate: s(r.DocDueDate).slice(0, 10),
    cardCode: s(r.CardCode),
    cardName: s(r.CardName),
    numAtCard: s(r.NumAtCard),
    total: Number(r.DocTotal ?? 0),
    currency: s(r.DocCurrency),
    open: s(r.DocumentStatus) !== 'bost_Close',
    state,
    stateLabel: state ? (STATE_LABELS as Record<string, string>)[state] ?? state : '',
    createdBy: createdByOf(r.U_SEND_TraCreatedBy) || s(r.U_SEND_UserName),
    steps: {
      draft: yes(r.U_SEND_TraStateB),
      quantities: yes(r.U_SEND_TraStateAC),
      prices: yes(r.U_SEND_TraStateAP),
      commercial: yes(r.U_SEND_TraStateAE),
      administrative: yes(r.U_SEND_TraStateAEDA),
    },
    orderCreated: text(r.U_SEND_TraOrdCre),
    cancelled: text(r.U_SEND_TraOrdCan),
    cancelReason: CANCEL_REASON_LABELS[reason] ?? reason,
  };
}

/**
 * Trace of the offer (SAPSEND «Transabilidad»), in order, without empty entries. State changes are written as
 * «time | La oferta cambió a estado …». PURE.
 */
export function offerTrace(r: Record<string, unknown>): string[] {
  const out: string[] = [];
  const add = (v: unknown) => {
    const t = text(v);
    if (t) out.push(t);
  };
  const state = (flag: unknown, time: unknown, label: string) => {
    if (yes(flag)) out.push(`${s(time) ? `${s(time)} | ` : ''}La oferta cambió a estado ${label}`);
  };
  add(r.U_SEND_TraCreatedBy);
  if (!text(r.U_SEND_TraCreatedBy) && text(r.U_SEND_UserName)) out.push(`Creada por ${text(r.U_SEND_UserName)}`);
  state(r.U_SEND_TraStateB, r.U_SEND_TraStateBTime, '"En borrador"');
  add(r.U_SEND_TraAproAC);
  state(r.U_SEND_TraStateAP, r.U_SEND_TraStateAPTime, '"En autorización de precios"');
  add(r.U_SEND_TraDenAP);
  add(r.U_SEND_TraCorP);
  add(r.U_SEND_TraAproAP);
  state(r.U_SEND_TraStateAE, r.U_SEND_TraStateAETime, '"En autorización de extracupo dirección comercial"');
  add(r.U_SEND_TraDenAE);
  add(r.U_SEND_TraAproAE);
  state(r.U_SEND_TraStateAEDA, r.U_SEND_TraStateAEDATime, '"En autorización de extracupo dirección administrativa"');
  add(r.U_SEND_TraDenAEDA);
  add(r.U_SEND_TraAproAEDA);
  add(r.U_SEND_TraOrdCre);
  const cancelled = text(r.U_SEND_TraOrdCan);
  const reason = CANCEL_REASON_LABELS[s(r.U_SEND_CanOfe)] ?? s(r.U_SEND_CanOfe);
  if (cancelled) out.push(reason ? `${cancelled} · ${reason}` : cancelled);
  return out;
}

/** Offer line of the view: price vs list price, requested, approved and backorder quantities. PURE. */
export function toLogLine(l: Record<string, unknown>) {
  const backorder = Number(l.RemainingOpenInventoryQuantity ?? l.RemainingOpenQuantity ?? 0);
  return {
    itemCode: s(l.ItemCode),
    description: s(l.ItemDescription),
    currency: s(l.Currency),
    price: Number(l.UnitPrice ?? l.Price ?? 0),
    listPrice: l.U_SEND_PriceLP == null || l.U_SEND_PriceLP === '' ? null : Number(l.U_SEND_PriceLP),
    warehouse: s(l.WarehouseCode),
    requested: l.U_HBT_Cantidad == null || l.U_HBT_Cantidad === '' ? null : Number(l.U_HBT_Cantidad),
    approved: Number(l.Quantity ?? 0),
    backorder,
    /** The line is already in the order (SAPSEND «En Orden»). */
    inOrder: backorder === 0,
  };
}

/** Credit block of the view (SAPSEND: limit, limit + tolerance, balance, «porcentaje de paso»). PURE. */
export function offerCredit(bp: Record<string, unknown>, docTotal: number, pctTolerance: number) {
  const limit = Number(bp.CreditLimit ?? 0);
  const balance = Number(bp.CurrentAccountBalance ?? 0);
  const committed = balance + Number(bp.OpenDeliveryNotesBalance ?? 0) + Number(bp.OpenOrdersBalance ?? 0) + docTotal;
  return {
    limit,
    limitWithTolerance: limit * (1 + pctTolerance / 100),
    pctTolerance,
    balance,
    /** SAPSEND: (balance + deliveries + orders + offer − limit) / limit. */
    overPct: limit > 0 ? Math.round(((committed - limit) / limit) * 1000) / 10 : null,
  };
}
