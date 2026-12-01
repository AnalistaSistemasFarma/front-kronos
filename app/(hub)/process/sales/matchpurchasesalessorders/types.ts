export type SapDocument = Record<string, unknown>;

export type OrderStatusLabel = 'Abierto' | 'Cerrado' | 'Cancelado';

export interface MatchOrderRow {
  id: string;
  supplier_company: string;
  client_company: string;
  supplier_company_id: number;
  client_company_id: number | null;
  purchase_order_id: string | null;
  purchase_order_entry: number | null;
  purchase_order_status: OrderStatusLabel | null;
  purchase_order_created_at: string | null;
  sales_order_id: string | null;
  sales_order_status: OrderStatusLabel | null;
  sales_order_created_at: string | null;
  sales_orders_count: number;
  sales_lookup_failed?: boolean;
  external_customer?: boolean;
  purchase_comments: string | null;
  sales_comments: string | null;
  total: number | null;
  currency: string | null;
  purchase_order: SapDocument | null;
  sales_orders: SapDocument[];
}

export interface MatchFilters {
  clients: string[];
  supplier: string;
  salesOrderId: string;
  purchaseOrderId: string;
  salesStatus: string;
  purchaseStatus: string;
  hasSalesOrder: string;
  date_from: string;
  date_to: string;
}

export const EMPTY_MATCH_FILTERS: MatchFilters = {
  clients: [],
  supplier: '',
  salesOrderId: '',
  purchaseOrderId: '',
  salesStatus: '',
  purchaseStatus: '',
  hasSalesOrder: '',
  date_from: '',
  date_to: '',
};

export interface MatchOrdersPage {
  rows: MatchOrderRow[];
  total: number | null;
  hasMore: boolean;
  nextSkip: number | null;
  scanned: number;
  warnings: string[];
}

export interface MatchOrderDetail {
  purchaseOrder: SapDocument | null;
  salesOrders: SapDocument[];
  warnings: string[];
}

export interface MatchAttachment {
  line: number;
  name: string;
  date: string | null;
}

export interface MatchCompanyOption {
  id: number;
  name: string;
}

export const EXTERNAL_COMPANIES: MatchCompanyOption[] = [
  { id: -1, name: 'ASISFARMA' },
  { id: -2, name: 'FRESENIUS' },
];

export const isExternalCompanyId = (id: number) => EXTERNAL_COMPANIES.some((c) => c.id === id);
