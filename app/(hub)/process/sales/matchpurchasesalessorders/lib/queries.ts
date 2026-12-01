import { odataString } from '@/lib/purchases/drafts';
import type { MatchOrderRow, OrderStatusLabel, SapDocument } from '../types';

export const PAGE_SIZE = 50;
export const OC_CHUNK = 20;

export const PURCHASE_ORDER_SELECT = [
  'DocEntry',
  'DocNum',
  'DocCurrency',
  'VatSum',
  'DocTotal',
  'DocTotalSys',
  'CardCode',
  'CardName',
  'DocDate',
  'DocDueDate',
  'CreationDate',
  'NumAtCard',
  'DocumentStatus',
  'Cancelled',
  'Comments',
  'PaymentGroupCode',
  'U_SEND_TraAproAE',
  'U_SEND_UserName',
  'U_SEND_Dep',
  'U_SEND_State',
  'U_SEND_InterComments',
  'U_link_factura',
  'U_consecutivo_drive',
  'U_Motivo_Can_Solicitud',
  'U_SEND_Transability',
  'U_SEND_OrdCom',
  'AttachmentEntry',
].join(',');

export const SALES_ORDER_SELECT = [
  'DocEntry',
  'DocNum',
  'DocDate',
  'DocDueDate',
  'CardCode',
  'CardName',
  'DocTotal',
  'DocCurrency',
  'DocumentStatus',
  'Cancelled',
  'NumAtCard',
  'AttachmentEntry',
  'Comments',
  'U_SEND_TraOrdCre',
].join(',');

export const CARDNAME_KEYWORDS: { match: RegExp; keyword: string }[] = [
  { match: /farmal[oó]gica/i, keyword: 'FARMALOGICA' },
  { match: /ryan/i, keyword: 'RYAN' },
  { match: /one\s*latam\s*onco|\bolp\s*onco\b/i, keyword: 'ONCO' },
  { match: /onelatam|one latam|\bolp\b/i, keyword: 'LATAM' },
  { match: /meditrack/i, keyword: 'MEDITRACK' },
  { match: /abamia/i, keyword: 'ABAMIA' },
  { match: /kelab/i, keyword: 'KELAB' },
  { match: /unidossis/i, keyword: 'UNIDOSSIS' },
  { match: /^\s*gss\b|group shared services/i, keyword: 'GSS' },
];

export function companyKeyword(companyName: string): string {
  const name = String(companyName ?? '').trim();
  return CARDNAME_KEYWORDS.find((k) => k.match.test(name))?.keyword ?? name;
}

const isDate = (v?: string) => Boolean(v && /^\d{4}-\d{2}-\d{2}$/.test(v));
const isDocNum = (v?: string) => Boolean(v && /^\d{1,9}$/.test(v));

export function statusClause(status?: string): string | null {
  switch (status) {
    case 'Abierto':
      return "DocumentStatus eq 'bost_Open'";
    case 'Cerrado':
      return "DocumentStatus eq 'bost_Close' and Cancelled eq 'tNO'";
    case 'Cancelado':
      return "Cancelled eq 'tYES'";
    default:
      return null;
  }
}

export interface PurchaseOrdersQuery {
  clientKeywords: string[];
  purchaseOrderId?: string;
  docNums?: number[];
  status?: string;
  dateFrom?: string;
  dateTo?: string;
  skip: number;
}

export function purchaseOrdersPath(q: PurchaseOrdersQuery): string {
  const parts: string[] = [];
  parts.push(`(${q.clientKeywords.map((k) => `contains(CardName,${odataString(k)})`).join(' or ')})`);
  if (isDocNum(q.purchaseOrderId)) parts.push(`DocNum eq ${Number(q.purchaseOrderId)}`);
  if (q.docNums && q.docNums.length > 0) {
    parts.push(`(${q.docNums.map((n) => `DocNum eq ${n}`).join(' or ')})`);
  }
  const status = statusClause(q.status);
  if (status) parts.push(status);
  if (isDate(q.dateFrom)) parts.push(`DocDate ge '${q.dateFrom}'`);
  if (isDate(q.dateTo)) parts.push(`DocDate le '${q.dateTo}'`);
  const skip = Math.max(0, Math.trunc(q.skip) || 0);
  return (
    `PurchaseOrders?$select=${PURCHASE_ORDER_SELECT}` +
    `&$filter=${parts.join(' and ')}` +
    `&$orderby=DocEntry desc&$top=${PAGE_SIZE}&$skip=${skip}&$inlinecount=allpages`
  );
}

export interface ExternalSalesQuery {
  customerKeyword: string;
  salesOrderId?: string;
  purchaseOrderRef?: string;
  status?: string;
  dateFrom?: string;
  dateTo?: string;
  skip: number;
  top: number;
}

export function externalSalesOrdersPath(q: ExternalSalesQuery): string {
  const parts = [`contains(CardName,${odataString(q.customerKeyword)})`];
  if (isDocNum(q.salesOrderId)) parts.push(`DocNum eq ${Number(q.salesOrderId)}`);
  if (isDocNum(q.purchaseOrderRef)) parts.push(`contains(NumAtCard,${odataString(String(q.purchaseOrderRef))})`);
  const status = statusClause(q.status);
  if (status) parts.push(status);
  if (isDate(q.dateFrom)) parts.push(`DocDate ge '${q.dateFrom}'`);
  if (isDate(q.dateTo)) parts.push(`DocDate le '${q.dateTo}'`);
  return (
    `Orders?$select=${SALES_ORDER_SELECT}` +
    `&$filter=${parts.join(' and ')}` +
    `&$orderby=DocEntry desc&$top=${Math.max(1, Math.trunc(q.top))}&$skip=${Math.max(0, Math.trunc(q.skip) || 0)}` +
    `&$inlinecount=allpages`
  );
}

export function salesOrdersByOcPath(docNums: number[], supplierKeyword: string): string {
  const byOc = docNums.map((n) => `contains(NumAtCard,${odataString(String(n))})`).join(' or ');
  return (
    `Orders?$select=${SALES_ORDER_SELECT}` +
    `&$filter=(${byOc}) and contains(CardName,${odataString(supplierKeyword)})` +
    `&$orderby=DocumentStatus desc,DocNum desc`
  );
}

export function salesOrderByDocNumPath(docNum: number, supplierKeyword: string): string {
  return (
    `Orders?$select=${SALES_ORDER_SELECT}` +
    `&$filter=DocNum eq ${docNum} and contains(CardName,${odataString(supplierKeyword)})`
  );
}

export const PURCHASE_ORDER_DETAIL_SELECT = `${PURCHASE_ORDER_SELECT},Address,U_SEND_TraOrdCre,DocumentLines`;
export const SALES_ORDER_DETAIL_SELECT = `${SALES_ORDER_SELECT},Address,ShipToCode,CreationDate,DocumentLines`;

export function purchaseOrderDetailPath(docNum: number, clientKeyword?: string | null): string {
  const byClient = clientKeyword ? ` and contains(CardName,${odataString(clientKeyword)})` : '';
  return (
    `PurchaseOrders?$select=${PURCHASE_ORDER_DETAIL_SELECT}` +
    `&$filter=DocNum eq ${docNum}${byClient}&$orderby=DocEntry desc&$top=1`
  );
}

export function salesOrdersDetailPath(docNums: number[], supplierKeyword: string): string {
  const byDocNum = docNums.map((n) => `DocNum eq ${n}`).join(' or ');
  return (
    `Orders?$select=${SALES_ORDER_DETAIL_SELECT}` +
    `&$filter=(${byDocNum}) and contains(CardName,${odataString(supplierKeyword)})` +
    `&$orderby=DocumentStatus desc,DocNum desc`
  );
}

export function purchaseOrderAttachmentEntryPath(docEntry: number): string {
  return `PurchaseOrders(${docEntry})?$select=AttachmentEntry`;
}

export function attachmentsPath(absoluteEntry: number): string {
  return `Attachments2(${absoluteEntry})`;
}

export function attachmentFileName(line: Record<string, unknown>): string {
  const base = String(line.FileName ?? '');
  const ext = line.FileExtension ? String(line.FileExtension) : '';
  return ext && !base.toLowerCase().endsWith(`.${ext.toLowerCase()}`) ? `${base}.${ext}` : base;
}

export function attachmentFilePath(absoluteEntry: number, fileName: string): string {
  return `Attachments2(${absoluteEntry})/$value?filename='${encodeURIComponent(fileName.replace(/'/g, "''"))}'`;
}

export function chunk<T>(items: T[], size = OC_CHUNK): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

export function numAtCardMatches(numAtCard: unknown, docNum: number): boolean {
  return new RegExp(`(^|\\D)${docNum}(\\D|$)`).test(String(numAtCard ?? ''));
}

export function extractOcNumbers(numAtCard: unknown): number[] {
  const found = String(numAtCard ?? '').match(/\d{1,9}/g) ?? [];
  return [...new Set(found.map(Number))];
}

export function mapStatus(documentStatus: unknown, cancelled?: unknown): OrderStatusLabel {
  if (String(cancelled ?? '') === 'tYES') return 'Cancelado';
  return String(documentStatus ?? '') === 'bost_Open' ? 'Abierto' : 'Cerrado';
}

const dateOnly = (v: unknown) => (v ? String(v).slice(0, 10) : '');
const textOrNull = (v: unknown) => (v == null || String(v).trim() === '' ? null : String(v));

export function toExternalSalesRow(
  so: SapDocument,
  provider: { id: number; name: string },
  customer: { id: number; name: string }
): MatchOrderRow {
  const total = Number(so.DocTotal);
  return {
    id: `ov-${provider.id}-${so.DocEntry}`,
    supplier_company: customer.name,
    client_company: provider.name,
    supplier_company_id: customer.id,
    client_company_id: provider.id,
    purchase_order_id: null,
    purchase_order_entry: null,
    purchase_order_status: null,
    purchase_order_created_at: null,
    sales_order_id: String(so.DocNum ?? ''),
    sales_order_status: mapStatus(so.DocumentStatus, so.Cancelled),
    sales_order_created_at: dateOnly(so.DocDate),
    sales_orders_count: 1,
    external_customer: true,
    purchase_comments: null,
    sales_comments: textOrNull(so.U_SEND_TraOrdCre ?? ''),
    total: Number.isFinite(total) ? total : null,
    currency: textOrNull(so.DocCurrency),
    purchase_order: null,
    sales_orders: [so],
  };
}

export function toMatchRow(
  po: SapDocument,
  supplierName: string,
  clientName: string,
  salesOrders: SapDocument[],
  salesLookupFailed = false,
  ids: { supplier: number; client: number | null } = { supplier: 0, client: null }
): MatchOrderRow {
  const first = salesOrders[0];
  const total = Number(po.DocTotal);
  return {
    id: `${po.DocEntry}`,
    supplier_company: supplierName,
    client_company: clientName,
    supplier_company_id: ids.supplier,
    client_company_id: ids.client,
    purchase_order_id: String(po.DocNum ?? ''),
    purchase_order_entry: Number(po.DocEntry),
    purchase_order_status: mapStatus(po.DocumentStatus, po.Cancelled),
    purchase_order_created_at: dateOnly(po.DocDate),
    sales_order_id: first ? String(first.DocNum ?? '') : null,
    sales_order_status: first ? mapStatus(first.DocumentStatus, first.Cancelled) : null,
    sales_order_created_at: first ? dateOnly(first.DocDate) : null,
    sales_orders_count: salesOrders.length,
    sales_lookup_failed: salesLookupFailed || undefined,
    purchase_comments: textOrNull(po.Comments ?? ''),
    sales_comments: first ? textOrNull(first.U_SEND_TraOrdCre ?? '') : null,
    total: Number.isFinite(total) ? total : null,
    currency: textOrNull(po.DocCurrency),
    purchase_order: po,
    sales_orders: salesOrders,
  };
}
