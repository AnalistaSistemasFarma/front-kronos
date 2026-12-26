/**
 * Catalog origin "sap_documents": standard SAP Business One documents read from the Service
 * Layer of each company (sap_endpoints), GET only — the same read path as olp_sales_summary.
 * No SQL against SAP and no SAP objects are created.
 *
 * A FAMILY is a fixed set of SAP entities (with a sign, e.g. purchases = purchase invoices
 * minus purchase credit notes). Its COLUMNS play the role sys.columns plays for a SQL view:
 * the administrator maps catalog fields to them, and only these names are accepted. Adding a
 * family or a column is a code change (reviewed); using them is configuration.
 *
 * Every family exposes the same standard columns (company, number, date, business partner,
 * salesperson / buyer, status, currency, amounts in local currency and, on lines, item, item
 * group, quantity and line total), so any family can be registered from the admin screen.
 *
 * Two fact grains (like olp_sales_summary):
 *   - header: one row per document;
 *   - line:   one row per document line, needed by line columns (item, item group, quantity…).
 *     Lines are read with $crossjoin and a short $select (about 10 fields instead of ~140 per
 *     line): verified in PRUEBAS 2026-12-10, 20.000 lines of Farmalógica in 16 s.
 *     Document-level columns (DocCountFlag, CancelledPct…) are filled only on the FIRST line of
 *     each document, so an average or median over line facts is still one value per document.
 *
 * Amounts are in local currency. Families with includeCancelled = false skip cancelled
 * documents (purchases / sales: net amounts); the others keep them with status "Cancelado" and
 * a null amount, so "% cancelados" can be measured while sums ignore them.
 */
import { documentLinks, type BaseIndex, type LinkValues } from './sap-links';
import { PURCHASE_CYCLE_COLUMNS } from './purchase-cycle';
import { brandText } from '../brand/config';

export const SAP_CONNECTION_KEY = 'sap_sl';

/**
 * Shape of the entity: marketing documents (OPOR, OINV…), stock transfers or payments.
 * 'cycle' is not one document: the rows are purchase chains built by ./purchase-cycle.ts.
 */
export type SapEntityKind = 'document' | 'transfer' | 'payment' | 'cycle';

export interface SapEntity {
  /** Service Layer entity set. */
  name: string;
  /** SAP object type (ObjType / BaseType), e.g. 22 = purchase order. */
  objectType: number;
  sign: 1 | -1;
  /** Value of the DocType column. */
  label: string;
  /** Prefix of DocLabel, e.g. "OC 123 · Proveedor". */
  short: string;
  /** Purchase requests have no business partner nor salesperson: the person is the requester (RequesterName). */
  requester?: boolean;
}

export type SapFamilyGroup = 'purchasing' | 'sales' | 'banking' | 'inventory';

export interface SapFamily {
  key: string;
  label: string;
  group: SapFamilyGroup;
  kind: SapEntityKind;
  entities: readonly SapEntity[];
  /** Months a header query may span. */
  maxMonths: number;
  /** Months a line-level query may span. */
  maxLineMonths: number;
  /** false: cancelled documents are skipped (net amount families). */
  includeCancelled: boolean;
  /** Label of the business partner for this family (Proveedor / Cliente / Socio de negocios). */
  partnerLabel: string;
  /**
   * 'line': the facts are ALWAYS one row per line (document-level values on the first line), so
   * every block of a page shares ONE read of the family. 'auto': header facts unless a block
   * needs a line field (the net families purchases / sales).
   */
  grain: 'line' | 'auto';
}

const E = {
  purchaseRequest: { name: 'PurchaseRequests', objectType: 1470000113, sign: 1, label: 'Solicitud de compra', short: 'SC', requester: true },
  purchaseOrder: { name: 'PurchaseOrders', objectType: 22, sign: 1, label: 'Orden de compra', short: 'OC' },
  goodsReceiptPo: { name: 'PurchaseDeliveryNotes', objectType: 20, sign: 1, label: 'Entrada de mercancía', short: 'EM' },
  apInvoice: { name: 'PurchaseInvoices', objectType: 18, sign: 1, label: 'Factura de proveedor', short: 'F' },
  apCreditNote: { name: 'PurchaseCreditNotes', objectType: 19, sign: -1, label: 'Nota crédito de proveedor', short: 'NC' },
  quotation: { name: 'Quotations', objectType: 23, sign: 1, label: 'Oferta de venta', short: 'OV' },
  salesOrder: { name: 'Orders', objectType: 17, sign: 1, label: 'Pedido de cliente', short: 'PED' },
  delivery: { name: 'DeliveryNotes', objectType: 15, sign: 1, label: 'Entrega', short: 'ENT' },
  arInvoice: { name: 'Invoices', objectType: 13, sign: 1, label: 'Factura', short: 'F' },
  arCreditNote: { name: 'CreditNotes', objectType: 14, sign: -1, label: 'Nota crédito', short: 'NC' },
  incomingPayment: { name: 'IncomingPayments', objectType: 24, sign: 1, label: 'Pago recibido', short: 'PR' },
  outgoingPayment: { name: 'VendorPayments', objectType: 46, sign: 1, label: 'Pago efectuado', short: 'PE' },
  stockTransfer: { name: 'StockTransfers', objectType: 67, sign: 1, label: 'Traslado de inventario', short: 'TR' },
  goodsIssue: { name: 'InventoryGenExits', objectType: 60, sign: 1, label: 'Salida de mercancía', short: 'SM' },
  goodsReceipt: { name: 'InventoryGenEntries', objectType: 59, sign: 1, label: 'Entrada de mercancía (inventario)', short: 'EI' },
} satisfies Record<string, SapEntity>;

/** Documents with the standard marketing shape (header + DocumentLines). */
const doc = (key: string, label: string, group: SapFamilyGroup, entity: SapEntity, partnerLabel: string): SapFamily => ({
  key,
  label,
  group,
  kind: 'document',
  entities: [entity],
  maxMonths: 24,
  maxLineMonths: 24,
  includeCancelled: true,
  partnerLabel,
  grain: 'line',
});

export const SAP_FAMILIES: ReadonlyMap<string, SapFamily> = new Map(
  (
    [
      {
        key: 'purchases',
        label: 'Compras: facturas de proveedor menos notas crédito de proveedor',
        group: 'purchasing',
        kind: 'document',
        entities: [E.apInvoice, E.apCreditNote],
        maxMonths: 12,
        maxLineMonths: 6,
        includeCancelled: false,
        partnerLabel: 'Proveedor',
        grain: 'auto',
      },
      {
        key: 'sales',
        label: 'Ventas: facturas de cliente menos notas crédito de cliente',
        group: 'sales',
        kind: 'document',
        entities: [E.arInvoice, E.arCreditNote],
        maxMonths: 12,
        maxLineMonths: 3,
        includeCancelled: false,
        partnerLabel: 'Cliente',
        grain: 'auto',
      },
      doc('purchase_requests', 'Solicitudes de compra (OPRQ)', 'purchasing', E.purchaseRequest, 'Proveedor'),
      doc('purchase_orders', 'Órdenes de compra (OPOR)', 'purchasing', E.purchaseOrder, 'Proveedor'),
      doc('goods_receipt_po', 'Entradas de mercancía de compra (OPDN)', 'purchasing', E.goodsReceiptPo, 'Proveedor'),
      doc('ap_invoices', 'Facturas de proveedor (OPCH)', 'purchasing', E.apInvoice, 'Proveedor'),
      doc('ap_credit_notes', 'Notas crédito de proveedor (ORPC)', 'purchasing', E.apCreditNote, 'Proveedor'),
      {
        key: 'purchase_cycle',
        label: 'Ciclo de compras: tiempos de solicitud, orden, factura y pago (SAPSEND y SAP)',
        group: 'purchasing',
        kind: 'cycle',
        entities: [],
        maxMonths: 24,
        maxLineMonths: 24,
        includeCancelled: true,
        partnerLabel: 'Proveedor',
        grain: 'line',
      },
      doc('sales_quotations', 'Ofertas de venta (OQUT)', 'sales', E.quotation, 'Cliente'),
      doc('sales_orders', 'Pedidos de cliente (ORDR)', 'sales', E.salesOrder, 'Cliente'),
      doc('deliveries', 'Entregas (ODLN)', 'sales', E.delivery, 'Cliente'),
      doc('ar_invoices', 'Facturas de cliente (OINV)', 'sales', E.arInvoice, 'Cliente'),
      doc('ar_credit_notes', 'Notas crédito de cliente (ORIN)', 'sales', E.arCreditNote, 'Cliente'),
      { ...doc('incoming_payments', 'Pagos recibidos (ORCT)', 'banking', E.incomingPayment, 'Cliente'), kind: 'payment' },
      { ...doc('outgoing_payments', 'Pagos efectuados (OVPM)', 'banking', E.outgoingPayment, 'Proveedor'), kind: 'payment' },
      { ...doc('stock_transfers', 'Traslados de inventario (OWTR)', 'inventory', E.stockTransfer, 'Socio de negocios'), kind: 'transfer' },
      doc('goods_issues', 'Salidas de mercancía (OIGE)', 'inventory', E.goodsIssue, 'Socio de negocios'),
      doc('goods_receipts', 'Entradas de mercancía de inventario (OIGN)', 'inventory', E.goodsReceipt, 'Socio de negocios'),
    ] satisfies SapFamily[]
  ).map((f) => [f.key, f])
);

export interface SapColumn {
  name: string;
  typeName: 'nvarchar' | 'int' | 'decimal' | 'date';
  /** Only on line facts. */
  line: boolean;
  /** Multiplied by the entity sign (credit notes subtract). */
  signed?: boolean;
  /** Suggested sensitivity when the field is created. */
  sensitive?: boolean;
  /** Kinds of family that have this column (default: every kind). */
  kinds?: readonly SapEntityKind[];
  /** Needs a lookup read from SAP only when a field uses it. */
  lookup?: 'itemGroups' | 'partnerGroups' | 'links' | 'factor';
  description: string;
}

/** The "columns" of the families (what sys.columns is for a view). */
export const SAP_DOCUMENT_COLUMNS: readonly SapColumn[] = [
  { name: 'CompanyId', typeName: 'int', line: false, description: brandText('Empresa (id SynerLink)') },
  { name: 'CompanyName', typeName: 'nvarchar', line: false, description: 'Empresa' },
  { name: 'DocKey', typeName: 'nvarchar', line: false, description: 'Documento único (empresa-tipo-DocEntry), para contar documentos' },
  { name: 'DocType', typeName: 'nvarchar', line: false, description: 'Tipo de documento' },
  { name: 'DocNum', typeName: 'int', line: false, description: 'Número del documento' },
  { name: 'DocLabel', typeName: 'nvarchar', line: false, description: 'Documento: tipo, número y socio' },
  { name: 'DocDate', typeName: 'date', line: false, description: 'Fecha contable' },
  { name: 'CreationDate', typeName: 'date', line: false, description: 'Fecha de creación en SAP' },
  { name: 'CardCode', typeName: 'nvarchar', line: false, description: 'Código del socio de negocios' },
  { name: 'CardName', typeName: 'nvarchar', line: false, description: 'Socio de negocios (proveedor o cliente)' },
  { name: 'CardGroup', typeName: 'nvarchar', line: false, lookup: 'partnerGroups', description: 'Grupo del socio de negocios' },
  { name: 'SalesPersonName', typeName: 'nvarchar', line: false, kinds: ['document', 'transfer'], description: 'Comprador o vendedor del documento (SalesPersons)' },
  { name: 'DocStatus', typeName: 'nvarchar', line: false, description: 'Estado: Abierto, Cerrado o Cancelado' },
  { name: 'DocCurrency', typeName: 'nvarchar', line: false, kinds: ['document', 'payment'], description: 'Moneda del documento' },
  { name: 'NetAmount', typeName: 'decimal', line: false, signed: true, kinds: ['document'], description: 'Neto sin IVA en moneda local (cabecera o línea según el detalle); vacío si el documento está cancelado' },
  { name: 'DocTotal', typeName: 'decimal', line: false, signed: true, kinds: ['document'], description: 'Total del documento con impuestos, moneda local; vacío si está cancelado' },
  { name: 'PaymentAmount', typeName: 'decimal', line: false, sensitive: true, kinds: ['payment'], description: 'Valor del pago (efectivo + transferencia + cheques + tarjetas), moneda local; en líneas, el valor aplicado a cada factura (sensible)' },
  { name: 'ActiveDocKey', typeName: 'nvarchar', line: false, description: 'Documento único si NO está cancelado (contar documentos vigentes)' },
  { name: 'CancelledDocKey', typeName: 'nvarchar', line: false, description: 'Documento único si está cancelado (contar cancelados)' },
  { name: 'CancelledPct', typeName: 'decimal', line: false, description: '100 si el documento está cancelado, 0 si no (promedio = % cancelados), una vez por documento' },
  // Document links (./sap-links.ts): one value per document, read from the line bases.
  { name: 'BaseDocType', typeName: 'nvarchar', line: false, kinds: ['document', 'transfer', 'payment'], lookup: 'links', description: 'Tipo del documento base (de qué documento se copió), o "Sin documento base"' },
  { name: 'BaseDocLabel', typeName: 'nvarchar', line: false, kinds: ['document', 'transfer', 'payment'], lookup: 'links', description: 'Documento base, p. ej. "SC 123"' },
  { name: 'BaseLinkedPct', typeName: 'decimal', line: false, kinds: ['document', 'transfer', 'payment'], lookup: 'links', description: '100 si alguna línea viene de un documento base, 0 si no (promedio = trazabilidad %), una vez por documento' },
  { name: 'LinkedDocKey', typeName: 'nvarchar', line: false, kinds: ['document', 'transfer', 'payment'], lookup: 'links', description: 'Documento único si tiene documento base (contar documentos con base)' },
  { name: 'LeadTimeDays', typeName: 'decimal', line: false, kinds: ['document', 'transfer', 'payment'], lookup: 'links', description: 'Días hábiles (Colombia) desde la creación del documento base más antiguo hasta la creación de este documento' },
  { name: 'LineKey', typeName: 'nvarchar', line: true, description: 'Línea única de un documento NO cancelado (contar líneas o ítems)' },
  { name: 'ItemCode', typeName: 'nvarchar', line: true, kinds: ['document', 'transfer'], description: 'Código del artículo' },
  { name: 'ItemLabel', typeName: 'nvarchar', line: true, kinds: ['document', 'transfer'], description: 'Artículo: código y descripción' },
  { name: 'ItemGroup', typeName: 'nvarchar', line: true, kinds: ['document', 'transfer'], lookup: 'itemGroups', description: 'Grupo de artículos' },
  { name: 'ItemFactor', typeName: 'nvarchar', line: true, kinds: ['document'], lookup: 'factor', description: 'Factor de costo: mapa configurable del catálogo (cuenta contable o grupo de artículos), "Sin clasificar" si no hay regla' },
  { name: 'AccountCode', typeName: 'nvarchar', line: true, kinds: ['document'], description: 'Cuenta contable de la línea' },
  { name: 'Quantity', typeName: 'decimal', line: true, signed: true, kinds: ['document', 'transfer'], description: 'Cantidad' },
  { name: 'WarehouseCode', typeName: 'nvarchar', line: true, kinds: ['document', 'transfer'], description: 'Bodega' },
  { name: 'FromWarehouseCode', typeName: 'nvarchar', line: true, kinds: ['transfer'], description: 'Bodega de origen (traslados)' },
  { name: 'CostingCode', typeName: 'nvarchar', line: true, kinds: ['document'], description: 'Centro de costo (norma de reparto 1)' },
  { name: 'LineStatus', typeName: 'nvarchar', line: true, kinds: ['document', 'transfer'], description: 'Estado de la línea: Abierta o Cerrada' },
  { name: 'UnitPrice', typeName: 'decimal', line: true, sensitive: true, kinds: ['document'], description: 'Precio unitario (sensible)' },
];

export const SAP_COLUMN_NAMES: readonly string[] = SAP_DOCUMENT_COLUMNS.map((c) => c.name);
const LINE_COLUMNS = new Set(SAP_DOCUMENT_COLUMNS.filter((c) => c.line).map((c) => c.name.toLowerCase()));

/** Columns a family exposes (sys.columns of the family). */
export function familyColumns(family: Pick<SapFamily, 'kind'>): SapColumn[] {
  if (family.kind === 'cycle') return PURCHASE_CYCLE_COLUMNS.map((c) => ({ ...c, line: false }));
  return SAP_DOCUMENT_COLUMNS.filter((c) => !c.kinds || c.kinds.includes(family.kind));
}

export function familyColumnNames(familyKey: string): string[] {
  const family = SAP_FAMILIES.get(familyKey);
  return family ? familyColumns(family).map((c) => c.name) : [];
}

export function isSapLineColumn(name: string | null | undefined): boolean {
  return Boolean(name) && LINE_COLUMNS.has(String(name).toLowerCase());
}

/** Lookups a set of columns needs (read from SAP only when a field uses them). */
export function lookupsNeeded(columns: Iterable<string>): Set<NonNullable<SapColumn['lookup']>> {
  const wanted = new Set([...columns].map((c) => c.toLowerCase()));
  return new Set(SAP_DOCUMENT_COLUMNS.filter((c) => c.lookup && wanted.has(c.name.toLowerCase())).map((c) => c.lookup!));
}

const LEGACY_HEADER = 'DocEntry,DocNum,DocDate,CardCode,CardName,SalesPersonCode,DocCurrency,DocTotal,VatSum,WTAmount,DiscountPercent,Cancelled';
const DOCUMENT_HEADER = `${LEGACY_HEADER},CreationDate,DocumentStatus`;
/** Purchase requests: the Service Layer refuses CardCode / CardName / SalesPersonCode on them. */
const REQUEST_HEADER = 'DocEntry,DocNum,DocDate,RequesterName,DocCurrency,DiscountPercent,Cancelled,CreationDate,DocumentStatus';
const DOCUMENT_LINE = 'LineNum,ItemCode,ItemDescription,Quantity,LineTotal,WarehouseCode,CostingCode,AccountCode,UnitPrice,LineStatus,BaseType,BaseEntry,BaseLine';
const TRANSFER_HEADER = 'DocEntry,DocNum,DocDate,CreationDate,CardCode,CardName,SalesPersonCode,DocumentStatus';
const TRANSFER_LINE = 'LineNum,ItemCode,ItemDescription,Quantity,WarehouseCode,FromWarehouseCode,BaseType,BaseEntry,LineStatus';
/** Payments: the applied invoices, checks and cards come inline (their $crossjoin key is the invoice, not the payment). */
const PAYMENT_HEADER = 'DocEntry,DocNum,DocDate,CardCode,CardName,DocCurrency,CashSum,TransferSum,Cancelled,PaymentInvoices,PaymentChecks,PaymentCreditCards';
const DATE = /^\d{4}-\d{2}-\d{2}$/;

export interface SapPath {
  entity: SapEntity;
  /** Header GET path. */
  path: string;
  /** Line GET path ($crossjoin with a short $select), only when lines are needed. */
  linesPath?: string;
}

function linesCollection(kind: SapEntityKind): string {
  return kind === 'transfer' ? 'StockTransferLines' : 'DocumentLines';
}

/** Service Layer GET paths of a family for a validated window (dates YYYY-MM-DD, never user text). */
export function sapFamilyPaths(family: SapFamily, window: { from: string; to: string }, lines: boolean): SapPath[] {
  if (!DATE.test(window.from) || !DATE.test(window.to)) throw new Error('invalid window');
  const header = family.kind === 'payment' ? PAYMENT_HEADER : family.kind === 'transfer' ? TRANSFER_HEADER : family.includeCancelled ? DOCUMENT_HEADER : LEGACY_HEADER;
  const lineSelect = family.kind === 'transfer' ? TRANSFER_LINE : DOCUMENT_LINE;
  const range = (prefix: string) => `${prefix}DocDate ge '${window.from}' and ${prefix}DocDate le '${window.to}'`;
  return family.entities.map((entity) => {
    // $orderby is REQUIRED: without it the Service Layer pages ($skip) over an unstable order and
    // repeats some rows while it skips others (verified in PRUEBAS 2026-12-10: 5.985 purchase orders
    // read as 5.411 to 5.630 distinct ones, different on every run).
    const out: SapPath = { entity, path: `${entity.name}?$select=${entity.requester ? REQUEST_HEADER : header}&$filter=${range('')}&$orderby=DocEntry` };
    if (lines && family.kind !== 'payment') {
      const coll = linesCollection(family.kind);
      const e = entity.name;
      out.linesPath =
        `$crossjoin(${e},${e}/${coll})?$expand=${e}($select=DocEntry),${e}/${coll}($select=${lineSelect})` +
        `&$filter=${e}/DocEntry eq ${e}/${coll}/DocEntry and ${range(`${e}/`)}` +
        `&$orderby=${e}/DocEntry,${e}/${coll}/LineNum`;
    }
    return out;
  });
}

export interface SapDocumentLine {
  LineNum?: number;
  ItemCode?: string | null;
  ItemDescription?: string | null;
  Quantity?: number;
  LineTotal?: number;
  WarehouseCode?: string | null;
  FromWarehouseCode?: string | null;
  CostingCode?: string | null;
  AccountCode?: string | null;
  UnitPrice?: number;
  Price?: number;
  LineStatus?: string | null;
  BaseType?: number | null;
  BaseEntry?: number | null;
  BaseLine?: number | null;
}

export interface SapDocument {
  DocEntry?: number;
  DocNum?: number;
  DocDate?: string;
  CreationDate?: string | null;
  CardCode?: string | null;
  CardName?: string | null;
  SalesPersonCode?: number | null;
  DocCurrency?: string | null;
  DocTotal?: number;
  VatSum?: number;
  WTAmount?: number;
  DiscountPercent?: number;
  Cancelled?: string;
  DocumentStatus?: string | null;
  RequesterName?: string | null;
  DocumentLines?: SapDocumentLine[];
  CashSum?: number;
  TransferSum?: number;
  PaymentInvoices?: Array<{ LineNum?: number; DocEntry?: number; SumApplied?: number; InvoiceType?: string | number | null }>;
  PaymentChecks?: Array<{ CheckSum?: number }>;
  PaymentCreditCards?: Array<{ CreditSum?: number }>;
}

/** One row of a $crossjoin(Entity,Entity/DocumentLines) answer. */
export type SapCrossjoinRow = Record<string, { DocEntry?: number } & SapDocumentLine>;

/** Attaches the $crossjoin lines to their documents (by DocEntry), keeping the line order. */
export function attachLines(docs: SapDocument[], rows: readonly SapCrossjoinRow[], entityName: string, collection: string = 'DocumentLines'): SapDocument[] {
  const byEntry = new Map<number, SapDocumentLine[]>();
  for (const r of rows) {
    const head = r[entityName];
    const line = r[`${entityName}/${collection}`];
    if (!head || !line || head.DocEntry === undefined) continue;
    const list = byEntry.get(head.DocEntry) ?? [];
    list.push(line);
    byEntry.set(head.DocEntry, list);
  }
  return docs.map((d) => ({ ...d, DocumentLines: (byEntry.get(Number(d.DocEntry)) ?? []).sort((a, b) => Number(a.LineNum ?? 0) - Number(b.LineNum ?? 0)) }));
}

export interface SapLookups {
  salesPeople: ReadonlyMap<number, string>;
  /** ItemCode -> group name (only loaded when a field needs ItemGroup). */
  itemGroups?: ReadonlyMap<string, string>;
  /** CardCode -> business partner group name (only loaded when a field needs CardGroup). */
  partnerGroups?: ReadonlyMap<string, string>;
  /** Base document headers (only loaded when a field needs a link column). */
  bases?: BaseIndex;
  /** Cost factor of a line (value map cost_factor, ./value-maps.ts), only when a field needs ItemFactor. */
  factor?: (companyId: number, itemGroup: string | null, account: string | null) => string;
}

const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : Number(v ?? 0) || 0);
const txt = (v: unknown) => (v === null || v === undefined || v === '' ? null : String(v).trim());
const day = (v: unknown) => (typeof v === 'string' && v.length >= 10 ? v.slice(0, 10) : null);

/** InvoiceType of a payment line: an object type ("13") or the Service Layer enum ("it_Invoice"). */
const INVOICE_TYPES: Record<string, number> = {
  it_Invoice: 13,
  it_CredItnote: 14,
  it_CreditNote: 14,
  it_PurchaseInvoice: 18,
  it_PurchaseCreditNote: 19,
  it_DownPayment: 203,
  it_PurchaseDownPayment: 204,
  it_JournalEntry: 30,
};
export function paymentInvoiceType(v: unknown): number | null {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  if (Number.isInteger(n) && n > 0) return n;
  return INVOICE_TYPES[String(v)] ?? null;
}

function statusOf(d: SapDocument): string {
  if (d.Cancelled === 'tYES') return 'Cancelado';
  if (d.DocumentStatus === 'bost_Close') return 'Cerrado';
  if (d.DocumentStatus === 'bost_Open') return 'Abierto';
  return d.DocumentStatus ? 'Cerrado' : 'Abierto';
}

/** Documents of one company -> rows keyed by SAP_DOCUMENT_COLUMNS (pure). */
export function sapDocumentRows(
  docs: readonly SapDocument[],
  entity: SapEntity,
  company: { id: number; name: string },
  lookups: SapLookups,
  lines: boolean,
  options: { includeCancelled?: boolean; buyerFallback?: string; kind?: SapEntityKind } = {}
): Array<Record<string, unknown>> {
  const out: Array<Record<string, unknown>> = [];
  const payment = options.kind === 'payment';
  for (const raw of docs) {
    // Payments: the applied invoices are the "lines" (their base documents); the amount is the money paid.
    const d: SapDocument = payment
      ? {
          ...raw,
          DocumentLines: (raw.PaymentInvoices ?? []).map((p, i) => ({ LineNum: p.LineNum ?? i, BaseType: paymentInvoiceType(p.InvoiceType), BaseEntry: p.DocEntry ?? null, LineTotal: num(p.SumApplied) })),
        }
      : raw;
    const paid = payment ? num(d.CashSum) + num(d.TransferSum) + (d.PaymentChecks ?? []).reduce((a, c) => a + num(c.CheckSum), 0) + (d.PaymentCreditCards ?? []).reduce((a, c) => a + num(c.CreditSum), 0) : 0;
    const cancelled = d.Cancelled === 'tYES';
    if (cancelled && !options.includeCancelled) continue;
    const salesPerson = d.SalesPersonCode != null && d.SalesPersonCode >= 0 ? lookups.salesPeople.get(Number(d.SalesPersonCode)) ?? null : null;
    const docKey = `${company.id}-${entity.name}-${d.DocEntry}`;
    const cardCode = txt(d.CardCode);
    const header = {
      CompanyId: company.id,
      CompanyName: company.name,
      DocKey: docKey,
      DocType: entity.label,
      DocNum: d.DocNum ?? null,
      DocLabel: `${entity.short} ${d.DocNum ?? ''} · ${txt(d.CardName) ?? ''}`.trim(),
      DocDate: day(d.DocDate),
      CreationDate: day(d.CreationDate) ?? day(d.DocDate),
      CardCode: cardCode,
      CardName: txt(d.CardName),
      CardGroup: cardCode ? lookups.partnerGroups?.get(cardCode) ?? 'Sin grupo' : 'Sin grupo',
      SalesPersonName: entity.requester ? txt(d.RequesterName) ?? 'Sin solicitante' : salesPerson ?? options.buyerFallback ?? 'Sin comprador',
      DocStatus: payment ? (d.Cancelled === 'tYES' ? 'Cancelado' : 'Registrado') : statusOf(d),
      // Ryan's local currency code is "$": every company of the group keeps its books in COP.
      DocCurrency: txt(d.DocCurrency) === '$' ? 'COP' : txt(d.DocCurrency),
      ActiveDocKey: cancelled ? null : docKey,
      CancelledDocKey: cancelled ? docKey : null,
    };
    const links: Partial<LinkValues> = lookups.bases
      ? documentLinks({ key: docKey, cancelled, createdDay: header.CreationDate, lines: d.DocumentLines ?? [] }, lookups.bases)
      : {};
    const noLinks: Partial<LinkValues> = lookups.bases ? { BaseLinkedPct: null, LinkedDocKey: null, LeadTimeDays: null } : {};
    const headerNet = cancelled ? null : entity.sign * (num(d.DocTotal) - num(d.VatSum) + num(d.WTAmount));
    const docTotal = cancelled ? null : entity.sign * num(d.DocTotal);
    const cancelledPct = cancelled ? 100 : 0;
    if (!lines) {
      out.push({ ...header, ...links, NetAmount: payment ? null : headerNet, DocTotal: docTotal, PaymentAmount: payment && !cancelled ? paid : null, CancelledPct: cancelledPct });
      continue;
    }
    const discount = 1 - num(d.DiscountPercent) / 100;
    const docLines = d.DocumentLines ?? [];
    if (docLines.length === 0) {
      // A document without lines still counts once (status, cancellations).
      out.push({ ...header, ...links, NetAmount: null, DocTotal: docTotal, PaymentAmount: payment && !cancelled ? paid : null, CancelledPct: cancelledPct, LineKey: null });
      continue;
    }
    docLines.forEach((l, i) => {
      const code = txt(l.ItemCode);
      const itemGroup = code ? lookups.itemGroups?.get(code) ?? 'Sin grupo' : 'Servicios';
      out.push({
        ...header,
        ...links,
        ...(i === 0 ? {} : noLinks),
        // Document-level values only once per document (first line).
        ActiveDocKey: header.ActiveDocKey,
        CancelledPct: i === 0 ? cancelledPct : null,
        DocTotal: i === 0 ? docTotal : null,
        NetAmount: cancelled || payment ? null : entity.sign * num(l.LineTotal) * discount,
        PaymentAmount: payment && !cancelled ? num(l.LineTotal) : null,
        LineKey: cancelled ? null : `${docKey}-${l.LineNum ?? i}`,
        ItemCode: code,
        ItemLabel: code ? (txt(l.ItemDescription) ? `${code} · ${txt(l.ItemDescription)}` : code) : txt(l.ItemDescription) ?? 'Servicio',
        ItemGroup: itemGroup,
        ItemFactor: lookups.factor ? lookups.factor(company.id, itemGroup, txt(l.AccountCode)) : null,
        AccountCode: txt(l.AccountCode),
        Quantity: entity.sign * num(l.Quantity),
        WarehouseCode: txt(l.WarehouseCode),
        FromWarehouseCode: txt(l.FromWarehouseCode),
        CostingCode: txt(l.CostingCode) ?? 'Sin centro de costo',
        LineStatus: l.LineStatus === 'bost_Close' ? 'Cerrada' : 'Abierta',
        UnitPrice: num(l.UnitPrice ?? l.Price),
      });
    });
  }
  return out;
}
