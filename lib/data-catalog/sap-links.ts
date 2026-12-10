/**
 * Document links of the SAP families (pure). In SAP Business One a document line points to
 * the line it was copied from: BaseType (object type), BaseEntry (DocEntry) and BaseLine.
 * TargetType is NOT a line property of the Service Layer (verified in PRUEBAS 2026-12-10),
 * so every link is read from the newer document towards its base.
 *
 * Generic for any pair of families: request -> purchase order, purchase order -> goods
 * receipt -> AP invoice, quotation -> order -> delivery -> invoice. Each document gets:
 *   - BaseDocType      type of the base document of its first linked line ("Sin documento base");
 *   - BaseDocLabel     e.g. "SC 123";
 *   - BaseLinkedPct    100 when at least one line has a base document, 0 otherwise
 *                      (average = traceability %), once per document, empty when cancelled;
 *   - LinkedDocKey     the document key when it is linked (count linked documents);
 *   - LeadTimeDays     Colombian business days from the creation date of its EARLIEST base
 *                      document to its own creation date (analisis-compras-sapsend: "alta" =
 *                      CreationDate), once per document, empty without a base or when cancelled.
 * Business days: Monday to Friday without Colombian holidays (the same calendar as the SLA of
 * requests: lib/requests-general/sla.ts). Days counted after the start up to the end: the
 * same day = 0.
 */
import { isBusinessDay } from '../requests-general/sla';

/** Object types the families know, with the entity to read the base header from. */
export const SAP_OBJECT_TYPES: ReadonlyMap<number, { entity: string; label: string; short: string }> = new Map([
  [1470000113, { entity: 'PurchaseRequests', label: 'Solicitud de compra', short: 'SC' }],
  [540000006, { entity: 'PurchaseQuotations', label: 'Oferta de compra', short: 'OFC' }],
  [22, { entity: 'PurchaseOrders', label: 'Orden de compra', short: 'OC' }],
  [20, { entity: 'PurchaseDeliveryNotes', label: 'Entrada de mercancía', short: 'EM' }],
  [18, { entity: 'PurchaseInvoices', label: 'Factura de proveedor', short: 'F' }],
  [21, { entity: 'PurchaseReturns', label: 'Devolución de compra', short: 'DEV' }],
  [23, { entity: 'Quotations', label: 'Oferta de venta', short: 'OV' }],
  [17, { entity: 'Orders', label: 'Pedido de cliente', short: 'PED' }],
  [15, { entity: 'DeliveryNotes', label: 'Entrega', short: 'ENT' }],
  [13, { entity: 'Invoices', label: 'Factura', short: 'F' }],
  [14, { entity: 'CreditNotes', label: 'Nota crédito', short: 'NC' }],
  [19, { entity: 'PurchaseCreditNotes', label: 'Nota crédito de proveedor', short: 'NC' }],
  [16, { entity: 'Returns', label: 'Devolución', short: 'DEV' }],
  [1250000001, { entity: 'InventoryTransferRequests', label: 'Solicitud de traslado', short: 'ST' }],
]);

/** Columns the links add to every document family (header level: one value per document). */
export const LINK_COLUMN_NAMES = ['BaseDocType', 'BaseDocLabel', 'BaseLinkedPct', 'LinkedDocKey', 'LeadTimeDays'] as const;

export function needsLinks(columns: Iterable<string>): boolean {
  const wanted = new Set([...columns].map((c) => c.toLowerCase()));
  return LINK_COLUMN_NAMES.some((c) => wanted.has(c.toLowerCase()));
}

export interface BaseRef {
  type: number;
  entry: number;
}

/** Distinct base documents referenced by lines, grouped by object type, with their DocEntry range. */
export function baseRanges(refs: Iterable<BaseRef>): Map<number, { min: number; max: number; entries: Set<number> }> {
  const out = new Map<number, { min: number; max: number; entries: Set<number> }>();
  for (const r of refs) {
    if (!SAP_OBJECT_TYPES.has(r.type) || !Number.isInteger(r.entry) || r.entry <= 0) continue;
    const g = out.get(r.type) ?? { min: r.entry, max: r.entry, entries: new Set<number>() };
    g.min = Math.min(g.min, r.entry);
    g.max = Math.max(g.max, r.entry);
    g.entries.add(r.entry);
    out.set(r.type, g);
  }
  return out;
}

/** GET path of the base headers of one type, by DocEntry range (integers only, never user text). */
export function baseHeadersPath(type: number, range: { min: number; max: number }): string {
  const t = SAP_OBJECT_TYPES.get(type);
  if (!t || !Number.isInteger(range.min) || !Number.isInteger(range.max)) throw new Error('invalid base');
  return `${t.entity}?$select=DocEntry,DocNum,DocDate,CreationDate&$filter=DocEntry ge ${range.min} and DocEntry le ${range.max}&$orderby=DocEntry`;
}

export interface BaseHeader {
  DocEntry?: number;
  DocNum?: number;
  DocDate?: string;
  CreationDate?: string | null;
}

/** "type|entry" -> base header (day + number). */
export type BaseIndex = ReadonlyMap<string, { day: string; docNum: number | null }>;

export function indexBaseHeaders(type: number, headers: readonly BaseHeader[]): Array<[string, { day: string; docNum: number | null }]> {
  const out: Array<[string, { day: string; docNum: number | null }]> = [];
  for (const h of headers) {
    const day = (h.CreationDate ?? h.DocDate ?? '').slice(0, 10);
    if (h.DocEntry === undefined || day.length !== 10) continue;
    out.push([`${type}|${h.DocEntry}`, { day, docNum: h.DocNum ?? null }]);
  }
  return out;
}

const DAY_MS = 86_400_000;

/** Colombian business days after `from` up to `to` (YYYY-MM-DD); null when `to` is before `from`. */
export function businessDaysBetween(from: string, to: string): number | null {
  const a = Date.parse(`${from}T00:00:00Z`);
  const b = Date.parse(`${to}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b) || b < a) return null;
  let n = 0;
  for (let t = a + DAY_MS; t <= b; t += DAY_MS) if (isBusinessDay(new Date(t))) n += 1;
  return n;
}

export interface LinkValues {
  BaseDocType: string;
  BaseDocLabel: string | null;
  BaseLinkedPct: number | null;
  LinkedDocKey: string | null;
  LeadTimeDays: number | null;
}

/** Link values of one document from its lines (pure). */
export function documentLinks(
  doc: { key: string; cancelled: boolean; createdDay: string | null; lines: ReadonlyArray<{ BaseType?: number | null; BaseEntry?: number | null }> },
  bases: BaseIndex
): LinkValues {
  const linked = doc.lines.filter((l) => l.BaseType !== null && l.BaseType !== undefined && l.BaseType > 0 && l.BaseEntry);
  const first = linked[0];
  const type = first ? SAP_OBJECT_TYPES.get(Number(first.BaseType)) : undefined;
  const firstBase = first ? bases.get(`${first.BaseType}|${first.BaseEntry}`) : undefined;
  let earliest: string | null = null;
  for (const l of linked) {
    const b = bases.get(`${l.BaseType}|${l.BaseEntry}`);
    if (b && (earliest === null || b.day < earliest)) earliest = b.day;
  }
  return {
    BaseDocType: type?.label ?? (first ? `Tipo ${first.BaseType}` : 'Sin documento base'),
    BaseDocLabel: first ? `${type?.short ?? first.BaseType} ${firstBase?.docNum ?? first.BaseEntry}` : null,
    BaseLinkedPct: doc.cancelled ? null : linked.length ? 100 : 0,
    LinkedDocKey: !doc.cancelled && linked.length ? doc.key : null,
    LeadTimeDays: doc.cancelled || !earliest || !doc.createdDay ? null : businessDaysBetween(earliest, doc.createdDay),
  };
}
