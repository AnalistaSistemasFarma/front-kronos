/**
 * Purchase cycle (SAP family "purchase_cycle"): when each step of a purchase was created and
 * authorized, from the request to the payment. Pure: the Service Layer rows arrive as arguments.
 * A background job (./purchase-cycle-job.ts) builds the chains and stores them; dashboards only
 * read the stored rows (./purchase-cycle-store.ts), never the Service Layer.
 *
 * WHERE EACH TIMESTAMP LIVES (read in the SAPSEND code and measured on 12 months, 2026-12-22):
 *   request created      CreationDate + DocTime of the request DRAFT (Drafts, oPurchaseRequest).
 *   request authorized   SAPSEND posts the firm PurchaseRequest in the same operation that
 *                        authorizes the draft, so the firm document creation IS the authorization.
 *                        The approver is not recorded anywhere.
 *   order created        CreationDate + DocTime of the order DRAFT (oPurchaseOrders).
 *   order authorized     U_SEND_TraAproAE of the draft: "Autorizado por <person> el <timestamp>".
 *                        The firm order creation is NOT used: SAP rewrites CreationDate when a
 *                        firm order is modified through a SAP approval.
 *   goods received       creation of the first goods receipt copied from the order.
 *   invoice created      CreationDate + DocTime of the invoice DRAFT (oPurchaseInvoices).
 *   invoice authorized   U_SEND_Transability of the draft: "<date> <h:mm:ss a.m.> <person>: <note>".
 *   invoice posted       creation of the firm PurchaseInvoice.
 *   credit note          creation of the first credit note copied from the invoice.
 *   paid                 DocDate of the first payment applied to the invoice (SAP has no time).
 * UpdateDate is never used as a step date. A step without a timestamp stays null
 * ("Sin registro"); nothing is estimated.
 *
 * ROW RULE: one row per path request -> order -> invoice.
 *   - an order with several invoices gives one row per invoice;
 *   - a request split into several orders gives one row per order;
 *   - an order built from several requests uses the EARLIEST one; the others keep their own row;
 *   - pending and rejected drafts, requests without order and invoices without order also get a row.
 * The duration of a document is filled only on the FIRST row where the document appears, so
 * averages, medians and counts use every document exactly once.
 *
 * DATE RULE: a path belongs to the day its first known step happened (ChainDate). A path whose
 * request or order is older than the documents read started before the window: it is left out.
 */
import { businessDaysBetween } from './sap-links';
import { brandText } from '../brand/config';

export const NO_RECORD = 'Sin registro';
/** Drafts are read this many days before the window, so an old draft is found for a newer firm document. */
export const DRAFT_LOOKBACK_DAYS = 92;
/** Clock differences between the browser of the approver, SAPSEND and SAP (SAP cuts the seconds). */
const CLOCK_TOLERANCE_HOURS = 1;
/** Window to pair an authorized draft without U_SEND_SolCom with its firm request. */
const SIGNATURE_MS = 120_000;

const REQUEST_TYPE = 1470000113;
const ORDER_TYPE = 22;
const RECEIPT_TYPE = 20;
const INVOICE_TYPE = 18;

export const CYCLE_STEPS = [
  'Solicitud en borrador',
  'Solicitud en cotización',
  'Solicitud por autorizar',
  'Solicitud rechazada',
  'Solicitud autorizada sin orden',
  'Orden en borrador',
  'Orden por autorizar',
  'Orden rechazada',
  'Orden sin factura',
  'Factura por autorizar',
  'Factura rechazada',
  'Factura autorizada sin contabilizar',
  'Factura contabilizada sin pago',
  'Pagada',
  'Cancelada',
] as const;
export type CycleStep = (typeof CYCLE_STEPS)[number];

export interface CycleHeader {
  DocEntry?: number;
  DocNum?: number;
  CreationDate?: string | null;
  DocTime?: string | null;
  UpdateDate?: string | null;
  UpdateTime?: string | null;
  DocumentStatus?: string | null;
  Cancelled?: string | null;
  RequesterName?: string | null;
  CardCode?: string | null;
  CardName?: string | null;
  NumAtCard?: string | null;
  U_SEND_State?: string | null;
  U_SEND_SolCom?: string | number | null;
  U_SEND_OrdCom?: string | number | null;
  U_SEND_UserName?: string | null;
  U_SEND_TraAproAE?: string | null;
  U_SEND_Transability?: string | null;
}

export interface CycleLine {
  LineNum?: number;
  BaseType?: number | null;
  BaseEntry?: number | null;
}

/** One row of $crossjoin(Entity,Entity/DocumentLines). */
export type CycleLineRow = Record<string, ({ DocEntry?: number } & CycleLine) | undefined>;

export interface CyclePayment {
  DocEntry?: number;
  DocNum?: number;
  DocDate?: string | null;
  Cancelled?: string | null;
  PaymentInvoices?: Array<{ DocEntry?: number; InvoiceType?: string | number | null }>;
}

/** Every Service Layer read of one company, by name. */
export interface CycleInput {
  requestDrafts: CycleHeader[];
  orderDrafts: CycleHeader[];
  orderDraftLines: CycleLineRow[];
  invoiceDrafts: CycleHeader[];
  invoiceDraftLines: CycleLineRow[];
  requests: CycleHeader[];
  orders: CycleHeader[];
  orderLines: CycleLineRow[];
  receipts: CycleHeader[];
  receiptLines: CycleLineRow[];
  invoices: CycleHeader[];
  invoiceLines: CycleLineRow[];
  creditNotes: CycleHeader[];
  creditNoteLines: CycleLineRow[];
  payments: CyclePayment[];
}

// ---------------------------------------------------------------------------
// Reads
// ---------------------------------------------------------------------------

const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** First creation day to read for a window that starts at `from`. */
export function cycleLoadFrom(from: string): string {
  if (!DAY.test(from)) throw new Error('invalid window');
  return new Date(Date.parse(`${from}T00:00:00Z`) - DRAFT_LOOKBACK_DAYS * 86_400_000).toISOString().slice(0, 10);
}

/** Incremental read: documents created or modified since a day, and payments after the last known one. */
export interface CycleChanges {
  since: string;
  lastPayment: number;
}

/** GET paths of one company (dates validated, never user text; $orderby always). */
export function cyclePaths(loadFrom: string, changes?: CycleChanges): Record<keyof CycleInput, string> {
  if (!DAY.test(loadFrom) || (changes && (!DAY.test(changes.since) || !Number.isInteger(changes.lastPayment)))) throw new Error('invalid window');
  const base = 'DocEntry,DocNum,CreationDate,DocTime,DocumentStatus,Cancelled';
  const partner = 'CardCode,CardName';
  const since = (prefix = '') =>
    `${prefix}CreationDate ge '${loadFrom}'` + (changes ? ` and (${prefix}UpdateDate ge '${changes.since}' or ${prefix}CreationDate ge '${changes.since}')` : '');
  const headers = (entity: string, select: string) => `${entity}?$select=${select}&$filter=${since()}&$orderby=DocEntry`;
  const drafts = (code: string, select: string) => `Drafts?$select=${base},U_SEND_State,U_SEND_UserName,${select}&$filter=DocObjectCode eq '${code}' and ${since()}&$orderby=DocEntry`;
  const lines = (entity: string, filter: string) =>
    `$crossjoin(${entity},${entity}/DocumentLines)?$expand=${entity}($select=DocEntry),${entity}/DocumentLines($select=LineNum,BaseType,BaseEntry)` +
    `&$filter=${entity}/DocEntry eq ${entity}/DocumentLines/DocEntry and ${filter}&$orderby=${entity}/DocEntry,${entity}/DocumentLines/LineNum`;
  const draftLines = (code: string) => lines('Drafts', `Drafts/DocObjectCode eq '${code}' and ${since('Drafts/')}`);
  const firmLines = (entity: string) => lines(entity, since(`${entity}/`));
  return {
    requestDrafts: drafts('oPurchaseRequest', 'RequesterName,UpdateDate,UpdateTime,U_SEND_SolCom'),
    orderDrafts: drafts('oPurchaseOrders', `${partner},RequesterName,U_SEND_OrdCom,U_SEND_TraAproAE`),
    orderDraftLines: draftLines('oPurchaseOrders'),
    invoiceDrafts: drafts('oPurchaseInvoices', `${partner},NumAtCard,U_SEND_Transability`),
    invoiceDraftLines: draftLines('oPurchaseInvoices'),
    // The Service Layer refuses CardCode on purchase requests and RequesterName on the other documents.
    requests: headers('PurchaseRequests', `${base},RequesterName,U_SEND_UserName,U_SEND_SolCom`),
    orders: headers('PurchaseOrders', `${base},${partner},U_SEND_UserName`),
    orderLines: firmLines('PurchaseOrders'),
    receipts: headers('PurchaseDeliveryNotes', base),
    receiptLines: firmLines('PurchaseDeliveryNotes'),
    invoices: headers('PurchaseInvoices', `${base},${partner},NumAtCard,U_SEND_UserName,U_SEND_Transability`),
    invoiceLines: firmLines('PurchaseInvoices'),
    creditNotes: headers('PurchaseCreditNotes', base),
    creditNoteLines: firmLines('PurchaseCreditNotes'),
    payments: `VendorPayments?$select=DocEntry,DocNum,DocDate,Cancelled,PaymentInvoices&$filter=${changes ? `DocEntry gt ${changes.lastPayment}` : `DocDate ge '${loadFrom}'`}&$orderby=DocEntry`,
  };
}

// ---------------------------------------------------------------------------
// Parsing (local time of Colombia, "YYYY-MM-DD HH:MM", no time zone conversion)
// ---------------------------------------------------------------------------

const text = (v: unknown): string | null => {
  const s = v === null || v === undefined ? '' : String(v).trim();
  return s === '' ? null : s;
};
const entryOf = (v: unknown): number | null => {
  const n = Number(text(v) ?? NaN);
  return Number.isInteger(n) && n > 0 ? n : null;
};

/** CreationDate + DocTime. */
export function createdAt(d: Pick<CycleHeader, 'CreationDate' | 'DocTime'>): string | null {
  const day = d.CreationDate?.slice(0, 10) ?? '';
  const time = d.DocTime?.slice(0, 5) ?? '';
  return DAY.test(day) && /^\d{2}:\d{2}$/.test(time) ? `${day} ${time}` : null;
}

export interface Approval {
  at: string;
  by: string | null;
}

/** "Autorizado por <person> el 2026-12-21 11:54:14" (order drafts). */
export function parseOrderApproval(value: string | null | undefined): Approval | null {
  const m = /el (\d{4}-\d{2}-\d{2}) (\d{2}:\d{2}):\d{2}\s*$/.exec(value ?? '');
  if (!m) return null;
  const by = (value ?? '').slice(0, m.index).replace(/^\s*Autorizado por/i, '').trim();
  return { at: `${m[1]} ${m[2]}`, by: by || null };
}

/** "2026-12-22 7:16:36 a.m. <person>: <note>" (invoice drafts). The note is never returned. */
export function parseInvoiceApproval(value: string | null | undefined): Approval | null {
  const m = /^\s*(\d{4}-\d{2}-\d{2}) (\d{1,2}):(\d{2}):\d{2} ([ap])\.?\s?m\.?\s*([^:]*)/i.exec(value ?? '');
  if (!m) return null;
  const hour = (Number(m[2]) % 12) + (m[4].toLowerCase() === 'p' ? 12 : 0);
  return { at: `${m[1]} ${String(hour).padStart(2, '0')}:${m[3]}`, by: m[5].trim().slice(0, 80) || null };
}

const ms = (at: string) => Date.parse(`${at.replace(' ', 'T')}:00Z`);

/** Elapsed hours; a small negative value is a clock difference (0), a larger one is not a duration (null). */
export function hoursBetween(from: string | null, to: string | null): number | null {
  if (!from || !to || from.length < 16 || to.length < 16) return null;
  const h = (ms(to) - ms(from)) / 3_600_000;
  if (!Number.isFinite(h) || h < -CLOCK_TOLERANCE_HOURS) return null;
  return Math.round(Math.max(0, h) * 100) / 100;
}

/** Colombian business days between two steps (same day = 0), with the same clock rule. */
export function daysBetween(from: string | null, to: string | null): number | null {
  if (!from || !to) return null;
  if (from.length >= 16 && to.length >= 16) {
    if (hoursBetween(from, to) === null) return null;
    if (to < from) return 0;
  }
  return businessDaysBetween(from.slice(0, 10), to.slice(0, 10));
}

function linesByEntry(rows: readonly CycleLineRow[], entity: string): Map<number, CycleLine[]> {
  const out = new Map<number, CycleLine[]>();
  for (const r of rows) {
    const entry = r[entity]?.DocEntry;
    const line = r[`${entity}/DocumentLines`];
    if (entry === undefined || !line) continue;
    const list = out.get(entry) ?? [];
    list.push(line);
    out.set(entry, list);
  }
  return out;
}

function basesOf(lines: readonly CycleLine[] | undefined, type: number): number[] {
  return [...new Set((lines ?? []).filter((l) => Number(l.BaseType) === type && l.BaseEntry).map((l) => Number(l.BaseEntry)))];
}

/**
 * Documents whose creation day was rewritten: DocEntry grows with time, so a document cannot be
 * created on a later day than a document with a higher DocEntry.
 */
export function rewrittenEntries(docs: readonly CycleHeader[]): Set<number> {
  const sorted = docs.filter((d) => d.DocEntry !== undefined && d.CreationDate).sort((a, b) => Number(b.DocEntry) - Number(a.DocEntry));
  const out = new Set<number>();
  let min = '9999-12-31';
  for (const d of sorted) {
    const day = String(d.CreationDate).slice(0, 10);
    if (day > min) out.add(Number(d.DocEntry));
    else min = day;
  }
  return out;
}

// ---------------------------------------------------------------------------
// Documents of the cycle
// ---------------------------------------------------------------------------

interface RequestNode {
  key: string;
  label: string;
  person: string | null;
  createdAt: string | null;
  authorizedAt: string | null;
  sapsend: boolean;
  cancelled: boolean;
  /** Step of a draft that was not authorized. */
  pending?: CycleStep;
}

interface OrderNode {
  key: string;
  label: string;
  person: string | null;
  buyer: string | null;
  supplier: string | null;
  createdAt: string | null;
  authorizedAt: string | null;
  approver: string | null;
  sapsend: boolean;
  cancelled: boolean;
  pending?: CycleStep;
  receipt: { label: string; at: string | null } | null;
}

interface InvoiceNode {
  key: string;
  label: string;
  person: string | null;
  supplier: string | null;
  createdAt: string | null;
  authorizedAt: string | null;
  approver: string | null;
  postedAt: string | null;
  sapsend: boolean;
  cancelled: boolean;
  pending?: CycleStep;
  creditNote: { label: string; at: string | null } | null;
  payment: { label: string; day: string } | null;
}

/** One path request -> order -> invoice, before the window and the once-per-document rule. */
export interface CyclePathRow {
  request: RequestNode | null;
  order: OrderNode | null;
  invoice: InvoiceNode | null;
  /** YYYY-MM-DD of the first known step. */
  day: string;
}

const isCancelled = (d: { Cancelled?: string | null }) => d.Cancelled === 'tYES';

function earlier(a: string | null, b: string | null): number {
  if (a === b) return 0;
  if (a === null) return 1;
  if (b === null) return -1;
  return a < b ? -1 : 1;
}

/**
 * Firm request of each authorized draft. U_SEND_SolCom holds the DocEntry of the firm request.
 * Drafts that lost it are paired by the signature SAPSEND leaves: it posts the firm request and
 * patches the draft seconds later, for the same person. Only an unambiguous pair is accepted.
 */
function pairRequests(drafts: readonly CycleHeader[], firm: readonly CycleHeader[]): { byFirm: Map<number, CycleHeader> } {
  const entries = new Set(firm.map((f) => Number(f.DocEntry)));
  const byFirm = new Map<number, CycleHeader>();
  const loose: CycleHeader[] = [];
  for (const d of drafts) {
    if (d.U_SEND_State !== 'A') continue;
    const entry = entryOf(d.U_SEND_SolCom);
    if (entry === null) loose.push(d);
    else if (entries.has(entry) && !byFirm.has(entry)) byFirm.set(entry, d);
  }
  const free = firm.filter((f) => !byFirm.has(Number(f.DocEntry)));
  const updated = (d: CycleHeader) => createdAt({ CreationDate: d.UpdateDate, DocTime: d.UpdateTime });
  const near = (d: CycleHeader, f: CycleHeader) => {
    const a = updated(d);
    const b = createdAt(f);
    return Boolean(a && b && text(d.U_SEND_UserName) && text(d.U_SEND_UserName) === text(f.U_SEND_UserName) && Math.abs(ms(a) - ms(b)) <= SIGNATURE_MS);
  };
  for (const d of loose) {
    const candidates = free.filter((f) => near(d, f));
    if (candidates.length !== 1 || loose.filter((o) => near(o, candidates[0])).length !== 1) continue;
    byFirm.set(Number(candidates[0].DocEntry), d);
  }
  return { byFirm };
}

/**
 * Firm invoice of each authorized draft: SAP copies the draft fields when the draft is posted, so
 * the authorization text matches; otherwise supplier + supplier invoice number. One to one, and
 * never with an invoice posted before the authorization.
 */
function pairInvoices(drafts: readonly CycleHeader[], firm: readonly CycleHeader[]): Map<number, CycleHeader> {
  const byText = new Map<string, CycleHeader[]>();
  const byNumber = new Map<string, CycleHeader[]>();
  const push = (m: Map<string, CycleHeader[]>, k: string, f: CycleHeader) => m.set(k, [...(m.get(k) ?? []), f]);
  for (const f of [...firm].sort((a, b) => Number(isCancelled(a)) - Number(isCancelled(b)) || Number(a.DocEntry) - Number(b.DocEntry))) {
    if (text(f.U_SEND_Transability)) push(byText, `${f.CardCode}|${text(f.U_SEND_Transability)}`, f);
    if (text(f.NumAtCard)) push(byNumber, `${f.CardCode}|${text(f.NumAtCard)!.toUpperCase()}`, f);
  }
  const used = new Set<number>();
  const out = new Map<number, CycleHeader>();
  const take = (d: CycleHeader, list: CycleHeader[] | undefined) => {
    const start = parseInvoiceApproval(d.U_SEND_Transability)?.at ?? createdAt(d);
    const hit = (list ?? []).find((f) => !used.has(Number(f.DocEntry)) && hoursBetween(start, createdAt(f)) !== null);
    if (!hit) return;
    used.add(Number(hit.DocEntry));
    out.set(Number(d.DocEntry), hit);
  };
  const authorized = drafts.filter((d) => d.U_SEND_State === 'A');
  for (const d of authorized) if (text(d.U_SEND_Transability)) take(d, byText.get(`${d.CardCode}|${text(d.U_SEND_Transability)}`));
  for (const d of authorized) if (!out.has(Number(d.DocEntry)) && text(d.NumAtCard)) take(d, byNumber.get(`${d.CardCode}|${text(d.NumAtCard)!.toUpperCase()}`));
  return out;
}

/** Every path of one company, newest first (pure). */
export function buildCyclePaths(input: CycleInput, companyId: number): CyclePathRow[] {
  const key = (kind: string, entry: unknown) => `${companyId}-${kind}-${entry}`;

  // Requests -----------------------------------------------------------------------------------------
  const requests = new Map<number, RequestNode>();
  const { byFirm } = pairRequests(input.requestDrafts, input.requests);
  const movedRequests = rewrittenEntries(input.requests);
  for (const f of input.requests) {
    const entry = Number(f.DocEntry);
    const draft = byFirm.get(entry);
    // SAPSEND writes the own DocEntry in the firm request it creates.
    const sapsend = Boolean(draft) || entryOf(f.U_SEND_SolCom) === entry;
    const firmAt = movedRequests.has(entry) ? null : createdAt(f);
    requests.set(entry, {
      key: key('PR', entry),
      label: `SC ${f.DocNum ?? ''}`,
      person: text(draft?.U_SEND_UserName) ?? text(f.U_SEND_UserName) ?? text(f.RequesterName),
      createdAt: draft ? createdAt(draft) : sapsend ? null : firmAt,
      authorizedAt: sapsend ? firmAt : null,
      sapsend,
      cancelled: isCancelled(f),
    });
  }
  const REQUEST_STEPS: Record<string, CycleStep> = { B: 'Solicitud en borrador', ENC: 'Solicitud en cotización', LA: 'Solicitud por autorizar', NAD: 'Solicitud rechazada' };
  const pendingRequests: RequestNode[] = input.requestDrafts
    .filter((d) => REQUEST_STEPS[d.U_SEND_State ?? ''])
    .map((d) => ({
      key: key('PRD', d.DocEntry),
      label: `SC preliminar ${d.DocNum ?? ''}`,
      person: text(d.U_SEND_UserName) ?? text(d.RequesterName),
      createdAt: createdAt(d),
      authorizedAt: null,
      sapsend: true,
      cancelled: false,
      pending: REQUEST_STEPS[d.U_SEND_State ?? ''],
    }));

  // Goods receipts -----------------------------------------------------------------------------------
  const receiptLines = linesByEntry(input.receiptLines, 'PurchaseDeliveryNotes');
  const movedReceipts = rewrittenEntries(input.receipts);
  const receiptOrders = new Map<number, number[]>();
  // Every receipt read is known, also the ones without a base order (see `older` below).
  for (const r of input.receipts) receiptOrders.set(Number(r.DocEntry), basesOf(receiptLines.get(Number(r.DocEntry)), ORDER_TYPE));
  const receiptOfOrder = new Map<number, { label: string; at: string | null }>();
  for (const r of [...input.receipts].sort((a, b) => Number(a.DocEntry) - Number(b.DocEntry))) {
    if (isCancelled(r)) continue;
    const entry = Number(r.DocEntry);
    for (const order of receiptOrders.get(entry) ?? []) {
      if (!receiptOfOrder.has(order)) receiptOfOrder.set(order, { label: `EM ${r.DocNum ?? ''}`, at: movedReceipts.has(entry) ? null : createdAt(r) });
    }
  }

  // Orders -------------------------------------------------------------------------------------------
  const draftOfOrder = new Map<number, CycleHeader>();
  for (const d of input.orderDrafts) {
    const docNum = entryOf(d.U_SEND_OrdCom);
    // An order withdrawn after its authorization keeps U_SEND_OrdCom with state NAD: it was authorized.
    if (docNum !== null && parseOrderApproval(d.U_SEND_TraAproAE) && !draftOfOrder.has(docNum)) draftOfOrder.set(docNum, d);
  }
  const authorizedDrafts = new Set(input.orders.map((f) => draftOfOrder.get(Number(f.DocNum))));
  const movedOrders = rewrittenEntries(input.orders);
  const orderLines = linesByEntry(input.orderLines, 'PurchaseOrders');
  const orders = new Map<number, { node: OrderNode; requests: number[] }>();
  for (const f of input.orders) {
    const entry = Number(f.DocEntry);
    const draft = draftOfOrder.get(Number(f.DocNum));
    const approval = draft ? parseOrderApproval(draft.U_SEND_TraAproAE) : null;
    orders.set(entry, {
      requests: basesOf(orderLines.get(entry), REQUEST_TYPE),
      node: {
        key: key('PO', entry),
        label: `OC ${f.DocNum ?? ''}`,
        person: text(f.U_SEND_UserName),
        buyer: draft ? text(draft.RequesterName) : null,
        supplier: text(f.CardName),
        createdAt: draft ? createdAt(draft) : movedOrders.has(entry) ? null : createdAt(f),
        authorizedAt: approval?.at ?? null,
        approver: approval?.by ?? null,
        sapsend: Boolean(draft),
        cancelled: isCancelled(f),
        receipt: receiptOfOrder.get(entry) ?? null,
      },
    });
  }
  const ORDER_STEPS: Record<string, CycleStep> = { B: 'Orden en borrador', LA: 'Orden por autorizar', NAD: 'Orden rechazada' };
  const orderDraftLines = linesByEntry(input.orderDraftLines, 'Drafts');
  const pendingOrders = input.orderDrafts
    .filter((d) => ORDER_STEPS[d.U_SEND_State ?? ''] && !authorizedDrafts.has(d))
    .map((d) => ({
      requests: basesOf(orderDraftLines.get(Number(d.DocEntry)), REQUEST_TYPE),
      node: {
        key: key('POD', d.DocEntry),
        label: `OC preliminar ${d.DocNum ?? ''}`,
        person: text(d.U_SEND_UserName),
        buyer: text(d.RequesterName),
        supplier: text(d.CardName),
        createdAt: createdAt(d),
        authorizedAt: null,
        approver: null,
        sapsend: true,
        cancelled: false,
        pending: ORDER_STEPS[d.U_SEND_State ?? ''],
        receipt: null,
      } satisfies OrderNode,
    }));

  // Invoices -----------------------------------------------------------------------------------------
  const creditOfInvoice = new Map<number, { label: string; at: string | null }>();
  const creditLines = linesByEntry(input.creditNoteLines, 'PurchaseCreditNotes');
  for (const c of [...input.creditNotes].sort((a, b) => Number(a.DocEntry) - Number(b.DocEntry))) {
    if (isCancelled(c)) continue;
    for (const inv of basesOf(creditLines.get(Number(c.DocEntry)), INVOICE_TYPE)) {
      if (!creditOfInvoice.has(inv)) creditOfInvoice.set(inv, { label: `NC ${c.DocNum ?? ''}`, at: createdAt(c) });
    }
  }
  const paymentOfInvoice = new Map<number, { label: string; day: string }>();
  for (const p of input.payments) {
    const day = p.DocDate?.slice(0, 10) ?? '';
    if (isCancelled(p) || !DAY.test(day)) continue;
    for (const i of p.PaymentInvoices ?? []) {
      if (String(i.InvoiceType) !== 'it_PurchaseInvoice' && Number(i.InvoiceType) !== INVOICE_TYPE) continue;
      const before = paymentOfInvoice.get(Number(i.DocEntry));
      if (!before || day < before.day) paymentOfInvoice.set(Number(i.DocEntry), { label: `PE ${p.DocNum ?? ''}`, day });
    }
  }
  const invoiceLines = linesByEntry(input.invoiceLines, 'PurchaseInvoices');
  const invoiceDraftLines = linesByEntry(input.invoiceDraftLines, 'Drafts');
  const ordersOfInvoice = (lines: readonly CycleLine[] | undefined) => ({
    orders: [...new Set([...basesOf(lines, ORDER_TYPE), ...basesOf(lines, RECEIPT_TYPE).flatMap((r) => receiptOrders.get(r) ?? [])])],
    // A receipt that was not read is older than the documents read.
    older: basesOf(lines, RECEIPT_TYPE).some((r) => !receiptOrders.has(r)),
  });
  const firmOfDraft = pairInvoices(input.invoiceDrafts, input.invoices);
  const draftOfFirm = new Map([...firmOfDraft].map(([draft, firm]) => [Number(firm.DocEntry), draft]));
  const draftByEntry = new Map(input.invoiceDrafts.map((d) => [Number(d.DocEntry), d]));
  const movedInvoices = rewrittenEntries(input.invoices);
  const invoices: Array<{ node: InvoiceNode; orders: number[]; older: boolean }> = [];
  for (const f of input.invoices) {
    const entry = Number(f.DocEntry);
    const lines = invoiceLines.get(entry);
    if (basesOf(lines, INVOICE_TYPE).length > 0) continue; // SAP reversal document of a cancelled invoice
    const draft = draftByEntry.get(draftOfFirm.get(entry) ?? -1);
    const approval = draft ? parseInvoiceApproval(draft.U_SEND_Transability) : null;
    const firmAt = movedInvoices.has(entry) ? null : createdAt(f);
    invoices.push({
      ...ordersOfInvoice(lines),
      node: {
        key: key('INV', entry),
        label: `F ${f.DocNum ?? ''}${text(f.NumAtCard) ? ` (${text(f.NumAtCard)})` : ''}`,
        person: text(draft?.U_SEND_UserName) ?? text(f.U_SEND_UserName),
        supplier: text(f.CardName),
        createdAt: draft ? createdAt(draft) : firmAt,
        authorizedAt: approval?.at ?? null,
        approver: approval?.by ?? null,
        postedAt: firmAt,
        sapsend: Boolean(draft),
        cancelled: isCancelled(f),
        creditNote: creditOfInvoice.get(entry) ?? null,
        payment: paymentOfInvoice.get(entry) ?? null,
      },
    });
  }
  const INVOICE_STEPS: Record<string, CycleStep> = { LA: 'Factura por autorizar', NAD: 'Factura rechazada', A: 'Factura autorizada sin contabilizar' };
  for (const d of input.invoiceDrafts) {
    const step = INVOICE_STEPS[d.U_SEND_State ?? ''];
    // A closed draft was posted: without a pair its firm invoice already has its own row.
    if (!step || firmOfDraft.has(Number(d.DocEntry)) || d.DocumentStatus === 'bost_Close') continue;
    const approval = parseInvoiceApproval(d.U_SEND_Transability);
    invoices.push({
      ...ordersOfInvoice(invoiceDraftLines.get(Number(d.DocEntry))),
      node: {
        key: key('INVD', d.DocEntry),
        label: `F preliminar ${d.DocNum ?? ''}${text(d.NumAtCard) ? ` (${text(d.NumAtCard)})` : ''}`,
        person: text(d.U_SEND_UserName),
        supplier: text(d.CardName),
        createdAt: createdAt(d),
        authorizedAt: step === 'Factura autorizada sin contabilizar' ? approval?.at ?? null : null,
        approver: step === 'Factura autorizada sin contabilizar' ? approval?.by ?? null : null,
        postedAt: null,
        sapsend: true,
        cancelled: false,
        pending: step,
        creditNote: null,
        payment: null,
      },
    });
  }

  // Paths --------------------------------------------------------------------------------------------
  const out: CyclePathRow[] = [];
  const push = (request: RequestNode | null, order: OrderNode | null, invoice: InvoiceNode | null) => {
    const first = [request?.createdAt, request?.authorizedAt, order?.createdAt, order?.authorizedAt, invoice?.createdAt, invoice?.postedAt].find((v) => v);
    if (first) out.push({ request, order, invoice, day: first.slice(0, 10) });
  };
  const invoicesOfOrder = new Map<number, InvoiceNode[]>();
  for (const i of invoices) {
    for (const o of i.orders) invoicesOfOrder.set(o, [...(invoicesOfOrder.get(o) ?? []), i.node]);
    if (i.orders.length === 0 && !i.older) push(null, null, i.node);
  }
  const usedRequests = new Set<number>();
  const primaryRequest = (entries: readonly number[]): { older: boolean; node: RequestNode | null } => {
    if (entries.some((e) => !requests.has(e))) return { older: true, node: null };
    const sorted = [...entries].sort((a, b) => earlier(startOf(requests.get(a)!), startOf(requests.get(b)!)) || a - b);
    if (sorted.length === 0) return { older: false, node: null };
    usedRequests.add(sorted[0]);
    return { older: false, node: requests.get(sorted[0])! };
  };
  for (const [entry, o] of orders) {
    const request = primaryRequest(o.requests);
    if (request.older) continue;
    const own = [...(invoicesOfOrder.get(entry) ?? [])].sort((a, b) => earlier(a.createdAt ?? a.postedAt, b.createdAt ?? b.postedAt));
    if (own.length === 0) push(request.node, o.node, null);
    for (const invoice of own) push(request.node, o.node, invoice);
  }
  for (const o of pendingOrders) {
    const request = primaryRequest(o.requests);
    if (!request.older) push(request.node, o.node, null);
  }
  for (const [entry, r] of requests) if (!usedRequests.has(entry)) push(r, null, null);
  for (const r of pendingRequests) push(r, null, null);
  return out.sort((a, b) => b.day.localeCompare(a.day));
}

function startOf(r: RequestNode): string | null {
  return r.createdAt ?? r.authorizedAt;
}

function stepOf(p: CyclePathRow): CycleStep {
  const { request, order, invoice } = p;
  if (invoice) {
    if (invoice.pending) return invoice.pending;
    if (invoice.cancelled) return 'Cancelada';
    return invoice.payment ? 'Pagada' : 'Factura contabilizada sin pago';
  }
  if (order) return order.pending ?? (order.cancelled ? 'Cancelada' : 'Orden sin factura');
  return request?.pending ?? (request?.cancelled ? 'Cancelada' : 'Solicitud autorizada sin orden');
}

function originOf(p: CyclePathRow): string {
  const docs = [p.request, p.order, p.invoice].filter((d) => d !== null);
  const n = docs.filter((d) => d.sapsend).length;
  return n === docs.length ? 'SAPSEND' : n === 0 ? 'SAP directo' : 'SAPSEND y SAP';
}

/** Durations of a chain and the document that owns each one (it is measured once per document). */
const SPANS: ReadonlyArray<{ name: string; owner: 'RequestKey' | 'OrderKey' | 'InvoiceKey' }> = [
  { name: 'RequestApproval', owner: 'RequestKey' },
  { name: 'RequestToOrder', owner: 'OrderKey' },
  { name: 'OrderApproval', owner: 'OrderKey' },
  { name: 'OrderToReceipt', owner: 'OrderKey' },
  { name: 'OrderToInvoice', owner: 'InvoiceKey' },
  { name: 'ReceiptToInvoice', owner: 'InvoiceKey' },
  { name: 'InvoiceApproval', owner: 'InvoiceKey' },
  { name: 'InvoicePosting', owner: 'InvoiceKey' },
  { name: 'FullCycle', owner: 'InvoiceKey' },
];
const DAY_SPANS: ReadonlyArray<{ column: string; owner: 'InvoiceKey' }> = [
  { column: 'PostingToPaymentDays', owner: 'InvoiceKey' },
  { column: 'RequestToPaymentDays', owner: 'InvoiceKey' },
];

/** One stored row: every column of the family but the company, with the durations of its own path. */
export type ChainRow = Record<string, string | number | null> & { ChainKey: string; ChainDate: string };

/** Paths -> rows of the snapshot. A step without a timestamp is null. */
export function chainRows(paths: readonly CyclePathRow[]): ChainRow[] {
  return paths.map((p) => {
    const { request: r, order: o, invoice: i } = p;
    const receivedAt = o?.receipt?.at ?? null;
    const paidDay = i?.payment?.day ?? null;
    const times: Record<string, [string | null | undefined, string | null | undefined]> = {
      RequestApproval: [r?.createdAt, r?.authorizedAt],
      RequestToOrder: [r?.authorizedAt, o?.createdAt],
      OrderApproval: [o?.sapsend ? o.createdAt : null, o?.authorizedAt],
      OrderToReceipt: [o?.authorizedAt, receivedAt],
      OrderToInvoice: [o?.authorizedAt, i?.createdAt],
      ReceiptToInvoice: [receivedAt, i?.createdAt],
      InvoiceApproval: [i?.createdAt, i?.authorizedAt],
      InvoicePosting: [i?.authorizedAt, i?.postedAt],
      FullCycle: [r?.createdAt, i?.postedAt],
    };
    const spans: Record<string, number | null> = {};
    for (const { name } of SPANS) {
      const [from, to] = times[name];
      spans[`${name}Hours`] = hoursBetween(from ?? null, to ?? null);
      spans[`${name}Days`] = daysBetween(from ?? null, to ?? null);
    }
    return {
      ChainKey: [r?.key, o?.key, i?.key].map((k) => k ?? '').join('|'),
      ChainDate: p.day,
      ChainLabel: [r?.label, o?.label, i?.label].filter(Boolean).join(' › ').slice(0, 200),
      CurrentStep: stepOf(p),
      Origin: originOf(p),
      Requester: r?.person ?? o?.person ?? i?.person ?? null,
      Buyer: o?.buyer ?? null,
      OrderApprover: o?.approver ?? null,
      InvoiceApprover: i?.approver ?? null,
      Supplier: i?.supplier ?? o?.supplier ?? null,
      RequestLabel: r?.label ?? null,
      OrderLabel: o?.label ?? null,
      ReceiptLabel: o?.receipt?.label ?? null,
      InvoiceLabel: i?.label ?? null,
      CreditNoteLabel: i?.creditNote?.label ?? null,
      PaymentLabel: i?.payment?.label ?? null,
      RequestCreatedAt: r?.createdAt ?? null,
      RequestAuthorizedAt: r?.authorizedAt ?? null,
      OrderCreatedAt: o?.createdAt ?? null,
      OrderAuthorizedAt: o?.authorizedAt ?? null,
      ReceivedAt: receivedAt,
      InvoiceCreatedAt: i?.createdAt ?? null,
      InvoiceAuthorizedAt: i?.authorizedAt ?? null,
      InvoicePostedAt: i?.postedAt ?? null,
      CreditNoteAt: i?.creditNote?.at ?? null,
      PaidAt: paidDay,
      RequestKey: r?.key ?? null,
      OrderKey: o?.key ?? null,
      InvoiceKey: i?.key ?? null,
      ReceivedOrderKey: o?.receipt ? o.key : null,
      PaidInvoiceKey: i?.payment ? i.key : null,
      ...spans,
      PostingToPaymentDays: daysBetween(i?.postedAt ?? null, paidDay),
      RequestToPaymentDays: daysBetween(r?.createdAt ?? null, paidDay),
    };
  });
}

/** Text columns that show NO_RECORD when they are empty. */
const TEXT_COLUMNS = [
  'Requester', 'Buyer', 'OrderApprover', 'InvoiceApprover', 'Supplier', 'RequestLabel', 'OrderLabel', 'ReceiptLabel', 'InvoiceLabel', 'CreditNoteLabel', 'PaymentLabel',
  'RequestCreatedAt', 'RequestAuthorizedAt', 'OrderCreatedAt', 'OrderAuthorizedAt', 'ReceivedAt', 'InvoiceCreatedAt', 'InvoiceAuthorizedAt', 'InvoicePostedAt', 'CreditNoteAt', 'PaidAt',
] as const;

/**
 * Stored rows of one company inside the window -> rows keyed by PURCHASE_CYCLE_COLUMNS. The
 * once-per-document rule runs here, after the window, so the row that keeps the duration of a
 * document is always one of the rows shown.
 */
export function purchaseCycleRows(chains: readonly ChainRow[], company: { id: number; name: string }, window: { from: string; to: string }, asOf: string | null = null): Array<Record<string, unknown>> {
  const seen = new Set<string>();
  const owns = (key: string | number | null) => {
    if (!key || seen.has(String(key))) return false;
    seen.add(String(key));
    return true;
  };
  const freshness = `${company.name}: ${asOf ?? NO_RECORD}`;
  return chains
    .filter((c) => c.ChainDate >= window.from && c.ChainDate <= window.to)
    .map((c) => {
      const row: Record<string, unknown> = { ...c, CompanyId: company.id, CompanyName: company.name, Freshness: freshness };
      const own = { RequestKey: owns(c.RequestKey), OrderKey: owns(c.OrderKey), InvoiceKey: owns(c.InvoiceKey) };
      for (const { name, owner } of SPANS) {
        if (own[owner]) continue;
        row[`${name}Hours`] = null;
        row[`${name}Days`] = null;
      }
      for (const { column, owner } of DAY_SPANS) if (!own[owner]) row[column] = null;
      for (const t of TEXT_COLUMNS) row[t] = c[t] ?? NO_RECORD;
      return row;
    });
}

const PERSON_COLUMNS = ['Requester', 'Buyer', 'OrderApprover', 'InvoiceApprover'] as const;
const nameKey = (name: string) => name.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, ' ').toLowerCase();

/**
 * People type their own name in SAPSEND, so the same person appears with and without accents or
 * capitals. Each name takes its most frequent spelling; only case, accents and spaces are ignored.
 */
export function unifyPeople(rows: Array<Record<string, unknown>>): void {
  const counts = new Map<string, number>();
  for (const r of rows) for (const c of PERSON_COLUMNS) if (typeof r[c] === 'string') counts.set(r[c] as string, (counts.get(r[c] as string) ?? 0) + 1);
  const best = new Map<string, { name: string; n: number }>();
  for (const [name, n] of counts) {
    const key = nameKey(name);
    const now = best.get(key);
    if (!now || n > now.n || (n === now.n && name < now.name)) best.set(key, { name, n });
  }
  const spelling = new Map([...counts.keys()].map((name) => [name, best.get(nameKey(name))!.name]));
  for (const r of rows) for (const c of PERSON_COLUMNS) if (typeof r[c] === 'string') r[c] = spelling.get(r[c] as string);
}

export interface CycleColumn {
  name: string;
  typeName: 'nvarchar' | 'int' | 'decimal' | 'date';
  description: string;
}

const dim = (name: string, description: string, typeName: CycleColumn['typeName'] = 'nvarchar'): CycleColumn => ({ name, typeName, description });
const span = (name: string, description: string): CycleColumn[] => [
  { name: `${name}Hours`, typeName: 'decimal', description: `Horas calendario: ${description}` },
  { name: `${name}Days`, typeName: 'decimal', description: `Días hábiles de Colombia: ${description}` },
];

/** The "columns" of the family (what sys.columns is for a view). */
export const PURCHASE_CYCLE_COLUMNS: readonly CycleColumn[] = [
  dim('CompanyId', brandText('Empresa (id SynerLink)'), 'int'),
  dim('CompanyName', 'Empresa'),
  dim('ChainDate', 'Día del primer paso conocido de la cadena', 'date'),
  dim('ChainLabel', 'Cadena: solicitud › orden › factura'),
  dim('CurrentStep', 'Paso actual de la cadena'),
  dim('Origin', 'SAPSEND, SAP directo o ambos'),
  dim('Requester', 'Solicitante'),
  dim('Buyer', 'Persona que creó la orden preliminar en SAPSEND'),
  dim('OrderApprover', 'Persona que autorizó la orden'),
  dim('InvoiceApprover', 'Persona que autorizó la factura'),
  dim('Supplier', 'Proveedor'),
  dim('RequestLabel', 'Solicitud de compra'),
  dim('OrderLabel', 'Orden de compra'),
  dim('ReceiptLabel', 'Primera entrada de mercancía de la orden'),
  dim('InvoiceLabel', 'Factura de proveedor (número SAP y número del proveedor)'),
  dim('CreditNoteLabel', 'Primera nota crédito de la factura'),
  dim('PaymentLabel', 'Primer pago aplicado a la factura'),
  dim('RequestCreatedAt', 'Fecha y hora de creación de la solicitud'),
  dim('RequestAuthorizedAt', 'Fecha y hora de autorización de la solicitud'),
  dim('OrderCreatedAt', 'Fecha y hora de creación de la orden preliminar'),
  dim('OrderAuthorizedAt', 'Fecha y hora de autorización de la orden'),
  dim('ReceivedAt', 'Fecha y hora de la primera entrada de mercancía'),
  dim('InvoiceCreatedAt', 'Fecha y hora de creación de la factura preliminar'),
  dim('InvoiceAuthorizedAt', 'Fecha y hora de autorización de la factura'),
  dim('InvoicePostedAt', 'Fecha y hora de contabilización de la factura en SAP'),
  dim('CreditNoteAt', 'Fecha y hora de la primera nota crédito'),
  dim('PaidAt', 'Fecha del primer pago (SAP no guarda la hora)'),
  dim('Freshness', 'Empresa y hora de la última actualización de sus datos'),
  dim('RequestKey', 'Solicitud única, para contar'),
  dim('OrderKey', 'Orden única, para contar'),
  dim('InvoiceKey', 'Factura única, para contar'),
  dim('ReceivedOrderKey', 'Orden única con entrada de mercancía, para contar'),
  dim('PaidInvoiceKey', 'Factura única con pago, para contar'),
  ...span('RequestApproval', 'de la creación a la autorización de la solicitud'),
  ...span('RequestToOrder', 'de la autorización de la solicitud a la creación de la orden'),
  ...span('OrderApproval', 'de la creación a la autorización de la orden'),
  ...span('OrderToReceipt', 'de la autorización de la orden a la primera entrada de mercancía'),
  ...span('OrderToInvoice', 'de la autorización de la orden a la creación de la factura'),
  ...span('ReceiptToInvoice', 'de la primera entrada de mercancía a la creación de la factura'),
  ...span('InvoiceApproval', 'de la creación a la autorización de la factura'),
  ...span('InvoicePosting', 'de la autorización a la contabilización de la factura'),
  ...span('FullCycle', 'de la creación de la solicitud a la contabilización de la factura'),
  { name: 'PostingToPaymentDays', typeName: 'decimal', description: 'Días hábiles de Colombia: de la contabilización de la factura al primer pago' },
  { name: 'RequestToPaymentDays', typeName: 'decimal', description: 'Días hábiles de Colombia: de la creación de la solicitud al primer pago' },
];

// ---------------------------------------------------------------------------
// Mirror of the documents (what the job keeps to read only the changes)
// ---------------------------------------------------------------------------

export const MIRROR_KINDS = [
  { kind: 'requestDrafts', entity: 'Drafts', lines: null },
  { kind: 'orderDrafts', entity: 'Drafts', lines: 'orderDraftLines' },
  { kind: 'invoiceDrafts', entity: 'Drafts', lines: 'invoiceDraftLines' },
  { kind: 'requests', entity: 'PurchaseRequests', lines: null },
  { kind: 'orders', entity: 'PurchaseOrders', lines: 'orderLines' },
  { kind: 'receipts', entity: 'PurchaseDeliveryNotes', lines: 'receiptLines' },
  { kind: 'invoices', entity: 'PurchaseInvoices', lines: 'invoiceLines' },
  { kind: 'creditNotes', entity: 'PurchaseCreditNotes', lines: 'creditNoteLines' },
  { kind: 'payments', entity: 'VendorPayments', lines: null },
] as const;
export type MirrorKind = (typeof MIRROR_KINDS)[number]['kind'];

export interface MirrorDoc {
  kind: MirrorKind;
  entry: number;
  docNum: number | null;
  /** JSON {h: header without empty fields, b: [[base type, base entry]]}. */
  payload: string;
}

/**
 * Service Layer answers -> documents to store. `seal` replaces the free note of an invoice
 * approval by a fingerprint: the note is not needed (only its equality), so it is never copied.
 */
export function toMirror(kind: MirrorKind, headers: ReadonlyArray<CycleHeader | CyclePayment>, lines: readonly CycleLineRow[], seal: (text: string) => string): MirrorDoc[] {
  const def = MIRROR_KINDS.find((k) => k.kind === kind)!;
  const byEntry = linesByEntry(lines, def.entity);
  const out = new Map<number, MirrorDoc>();
  for (const raw of headers) {
    const entry = Number(raw.DocEntry);
    if (!Number.isInteger(entry)) continue;
    const h: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(raw)) if (v !== null && v !== '' && !k.includes('odata')) h[k] = v;
    if (kind === 'payments') h.PaymentInvoices = ((raw as CyclePayment).PaymentInvoices ?? []).map((p) => ({ DocEntry: p.DocEntry, InvoiceType: p.InvoiceType }));
    const approval = text(h.U_SEND_Transability);
    if (approval) h.U_SEND_Transability = `${/^[^:]*:[^:]*:[^:]*/.exec(approval)?.[0].slice(0, 120) ?? ''}: ${seal(approval)}`;
    const seen = new Set<string>();
    const bases: Array<[number, number]> = [];
    for (const l of byEntry.get(entry) ?? []) {
      const base: [number, number] = [Number(l.BaseType), Number(l.BaseEntry)];
      if (!(base[0] > 0) || !(base[1] > 0) || seen.has(base.join())) continue;
      seen.add(base.join());
      bases.push(base);
    }
    out.set(entry, { kind, entry, docNum: raw.DocNum ?? null, payload: JSON.stringify({ h, b: bases }) });
  }
  return [...out.values()];
}

/** Stored documents of one company -> input of buildCyclePaths. */
export function fromMirror(docs: ReadonlyArray<Pick<MirrorDoc, 'kind' | 'payload'>>): CycleInput {
  const input: CycleInput = {
    requestDrafts: [], orderDrafts: [], orderDraftLines: [], invoiceDrafts: [], invoiceDraftLines: [], requests: [], orders: [], orderLines: [],
    receipts: [], receiptLines: [], invoices: [], invoiceLines: [], creditNotes: [], creditNoteLines: [], payments: [],
  };
  const defs = new Map(MIRROR_KINDS.map((k) => [k.kind as string, k]));
  for (const d of docs) {
    const def = defs.get(d.kind);
    if (!def) continue;
    const { h, b } = JSON.parse(d.payload) as { h: CycleHeader; b: Array<[number, number]> };
    (input[def.kind] as CycleHeader[]).push(h);
    if (def.lines) for (const [BaseType, BaseEntry] of b) input[def.lines].push({ [def.entity]: { DocEntry: h.DocEntry }, [`${def.entity}/DocumentLines`]: { BaseType, BaseEntry } });
  }
  return input;
}
