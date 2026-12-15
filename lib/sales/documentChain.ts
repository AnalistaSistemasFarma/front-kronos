/**
 * SAP document chain of a sales order: order -> deliveries -> invoices -> credit notes.
 * PURE: builds the OData $crossjoin paths and turns the rows into the chain shown in the
 * request detail. Target documents are found through the lines that reference their base
 * (BaseType / BaseEntry), so an invoice made directly from the order and one made from a
 * delivery are both found.
 */

import { collectElectronicInvoices, eInvoicePath, type EInvoiceEntity, type ElectronicInvoice } from './electronicInvoice';

export type ChainKind = 'order' | 'delivery' | 'invoice' | 'creditNote';

export interface ChainDoc {
  kind: ChainKind;
  docEntry: number;
  docNum: number | null;
  docDate: string | null;
  total: number | null;
  currency: string | null;
  /** Normalized status: open, closed or cancelled. */
  status: 'open' | 'closed' | 'cancelled' | null;
  /** DocEntries of the documents this one comes from (empty for the order). */
  baseEntries: number[];
  /** Kind of the base documents (an invoice may come from the order or from a delivery). */
  baseKind: ChainKind | null;
  /** Electronic invoicing data (invoices and credit notes only); null when SAP has none. */
  eInvoice?: ElectronicInvoice | null;
}

export interface DocumentChain {
  order: ChainDoc | null;
  deliveries: ChainDoc[];
  invoices: ChainDoc[];
  creditNotes: ChainDoc[];
}

/** SAP object types used in BaseType. */
export const SAP_OBJECT = { order: 17, delivery: 15, invoice: 13, creditNote: 14 } as const;

export type ChainEntity = 'DeliveryNotes' | 'Invoices' | 'CreditNotes';

const HEADER_FIELDS = 'DocEntry,DocNum,DocDate,DocTotal,DocCurrency,DocumentStatus,Cancelled';
/** Max base documents per query, so the $filter stays short. */
const MAX_BASES = 20;

/**
 * $crossjoin path for the documents of `entity` whose lines come from (baseType, baseEntries).
 * Always ordered by key (the Service Layer pages are unstable without $orderby).
 */
export function chainTargetsPath(entity: ChainEntity, baseType: number, baseEntries: number[]): string | null {
  const ids = [...new Set(baseEntries.filter((n) => Number.isInteger(n) && n > 0))].slice(0, MAX_BASES);
  if (!ids.length) return null;
  const lines = `${entity}/DocumentLines`;
  const or = ids.map((id) => `${lines}/BaseEntry eq ${id}`).join(' or ');
  return (
    `$crossjoin(${entity},${lines})` +
    `?$expand=${entity}($select=${HEADER_FIELDS}),${lines}($select=BaseType,BaseEntry)` +
    `&$filter=${entity}/DocEntry eq ${lines}/DocEntry and ${lines}/BaseType eq ${baseType} and (${or})` +
    `&$orderby=${entity}/DocEntry,${lines}/LineNum`
  );
}

/** Service Layer returns bost_Open / bost_Close on entities and O / C inside $crossjoin. */
export function normalizeStatus(documentStatus: unknown, cancelled: unknown): ChainDoc['status'] {
  const c = String(cancelled ?? '');
  if (c === 'tYES' || c === 'Y') return 'cancelled';
  const s = String(documentStatus ?? '');
  if (s === 'bost_Open' || s === 'O') return 'open';
  if (s === 'bost_Close' || s === 'C') return 'closed';
  return null;
}

export function toChainDoc(kind: ChainKind, d: Record<string, unknown>, baseEntries: number[] = [], baseKind: ChainKind | null = null): ChainDoc {
  return {
    kind,
    docEntry: Number(d.DocEntry),
    docNum: d.DocNum == null ? null : Number(d.DocNum),
    docDate: d.DocDate ? String(d.DocDate).slice(0, 10) : null,
    total: d.DocTotal == null ? null : Number(d.DocTotal),
    currency: d.DocCurrency == null ? null : String(d.DocCurrency),
    status: normalizeStatus(d.DocumentStatus, d.Cancelled),
    baseEntries: [...new Set(baseEntries)].sort((a, b) => a - b),
    baseKind,
  };
}

const KIND_BY_OBJECT: Record<number, ChainKind> = { 17: 'order', 15: 'delivery', 13: 'invoice', 14: 'creditNote' };

/** Unique documents of $crossjoin rows (one row per line), with the bases their lines reference. */
export function collectDocs(kind: ChainKind, entity: ChainEntity, rows: Record<string, unknown>[]): ChainDoc[] {
  const headers = new Map<number, Record<string, unknown>>();
  const bases = new Map<number, Set<number>>();
  const baseKinds = new Map<number, ChainKind>();
  for (const r of rows) {
    const h = (r[entity] ?? r) as Record<string, unknown>;
    const id = Number(h.DocEntry);
    if (!id) continue;
    if (!headers.has(id)) headers.set(id, h);
    const line = r[`${entity}/DocumentLines`] as Record<string, unknown> | undefined;
    const baseEntry = Number(line?.BaseEntry);
    if (baseEntry > 0) {
      if (!bases.has(id)) bases.set(id, new Set());
      bases.get(id)!.add(baseEntry);
      const bk = KIND_BY_OBJECT[Number(line?.BaseType)];
      if (bk) baseKinds.set(id, bk);
    }
  }
  return [...headers.entries()]
    .map(([id, h]) => toChainDoc(kind, h, [...(bases.get(id) ?? [])], baseKinds.get(id) ?? null))
    .sort((a, b) => a.docEntry - b.docEntry);
}

/** Merges documents found by several queries (an invoice may reference the order and a delivery). */
export function mergeDocs(...lists: ChainDoc[][]): ChainDoc[] {
  const byId = new Map<number, ChainDoc>();
  for (const d of lists.flat()) {
    const prev = byId.get(d.docEntry);
    if (!prev) {
      byId.set(d.docEntry, { ...d });
      continue;
    }
    prev.baseEntries = [...new Set([...prev.baseEntries, ...d.baseEntries])].sort((a, b) => a - b);
    // A delivery base says more than the order base: keep the closest one.
    if (prev.baseKind === 'order' && d.baseKind === 'delivery') prev.baseKind = 'delivery';
  }
  return [...byId.values()].sort((a, b) => a.docEntry - b.docEntry);
}

export function emptyChain(): DocumentChain {
  return { order: null, deliveries: [], invoices: [], creditNotes: [] };
}

/**
 * Reads the chain with an injected GET-all function. The calls run ONE AFTER ANOTHER on the
 * same Service Layer session (parallel calls with the same SAP user mixed companies).
 */
export async function readDocumentChain(
  orderEntry: number,
  getAll: (path: string) => Promise<Record<string, unknown>[]>,
  getOne: (path: string) => Promise<Record<string, unknown>>
): Promise<DocumentChain> {
  const chain = emptyChain();
  const order = await getOne(`Orders(${orderEntry})?$select=${HEADER_FIELDS}`);
  chain.order = toChainDoc('order', order);

  const run = async (kind: ChainKind, entity: ChainEntity, baseType: number, entries: number[]) => {
    const path = chainTargetsPath(entity, baseType, entries);
    return path ? collectDocs(kind, entity, await getAll(path)) : [];
  };

  chain.deliveries = await run('delivery', 'DeliveryNotes', SAP_OBJECT.order, [orderEntry]);
  const invoicesFromOrder = await run('invoice', 'Invoices', SAP_OBJECT.order, [orderEntry]);
  const invoicesFromDeliveries = await run('invoice', 'Invoices', SAP_OBJECT.delivery, chain.deliveries.map((d) => d.docEntry));
  chain.invoices = mergeDocs(invoicesFromOrder, invoicesFromDeliveries);
  chain.creditNotes = await run('creditNote', 'CreditNotes', SAP_OBJECT.invoice, chain.invoices.map((d) => d.docEntry));
  await attachElectronicInvoices(chain.invoices, 'Invoices', getAll);
  await attachElectronicInvoices(chain.creditNotes, 'CreditNotes', getAll);
  return chain;
}

/**
 * Adds the e-invoice data (viewer link, status) to the documents. A separate query, so a
 * company without the U_HBT_* fields (the $select fails) still gets its chain, just without it.
 */
export async function attachElectronicInvoices(
  docs: ChainDoc[],
  entity: EInvoiceEntity,
  getAll: (path: string) => Promise<Record<string, unknown>[]>
): Promise<void> {
  const path = eInvoicePath(entity, docs.map((d) => d.docEntry));
  if (!path) return;
  let byEntry: Map<number, ElectronicInvoice>;
  try {
    byEntry = collectElectronicInvoices(await getAll(path));
  } catch (error) {
    console.warn(`E-invoice fields not available for ${entity}:`, error instanceof Error ? error.message : error);
    return;
  }
  for (const d of docs) d.eInvoice = byEntry.get(d.docEntry) ?? null;
}
