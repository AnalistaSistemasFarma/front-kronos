/**
 * Supplier invoices (SAP drafts) shown as rows of the authorization list, next to the SynerLink tasks.
 * An invoice has no task: its row id is synthetic and negative, so it never matches a task id.
 */
export const INVOICE_ROW_TYPE = 'Facturas';

const DOC_ENTRY_SPAN = 1e10;
const BOGOTA_OFFSET_MS = -5 * 60 * 60 * 1000;

export interface InvoiceRef {
  companyId: number;
  docEntry: number;
}

export interface InvoiceInboxItem extends InvoiceRef {
  company: string;
  cardName: string;
  cardCode: string;
  invoiceNumber: string;
  total: number;
  currency: string;
  createdAt: string | null;
  createdBy: string | null;
  department: string;
}

export interface InvoiceAuthorizationRow {
  id: number;
  /** SAP draft number, shown where a task shows its request number. */
  id_request_general: number;
  subject: string;
  company: string;
  id_company: number;
  type_authorization: string;
  task: null;
  requester: string;
  created_at: string;
  arrived_at: string;
  resolved_at: string | null;
  status: 'pendiente' | 'autorizado' | 'rechazado';
  resolution: null;
  invoice: InvoiceRef & { summary: string };
}

export function invoiceRowId({ companyId, docEntry }: InvoiceRef): number {
  return -(companyId * DOC_ENTRY_SPAN + docEntry);
}

export function toInvoiceRow(item: InvoiceInboxItem): InvoiceAuthorizationRow {
  const supplier = item.cardName || item.cardCode;
  const total = Number.isFinite(item.total)
    ? `${item.total.toLocaleString('es-CO', { maximumFractionDigits: 0 })} ${item.currency}`.trim()
    : '';
  const createdAt = item.createdAt ?? '';
  return {
    id: invoiceRowId(item),
    id_request_general: item.docEntry,
    subject: [item.invoiceNumber ? `Factura ${item.invoiceNumber}` : 'Factura sin número', supplier]
      .filter(Boolean)
      .join(' · '),
    company: item.company,
    id_company: item.companyId,
    type_authorization: INVOICE_ROW_TYPE,
    task: null,
    requester: item.createdBy || '—',
    created_at: createdAt,
    arrived_at: createdAt,
    resolved_at: null,
    status: 'pendiente',
    resolution: null,
    invoice: {
      companyId: item.companyId,
      docEntry: item.docEntry,
      summary: [total, item.department].filter(Boolean).join(' · '),
    },
  };
}

/** Fresh inbox plus the invoices decided in this visit: SAP only returns the pending ones. */
export function refreshInvoiceRows(
  previous: readonly InvoiceAuthorizationRow[],
  fresh: readonly InvoiceAuthorizationRow[]
): InvoiceAuthorizationRow[] {
  const freshIds = new Set(fresh.map((r) => r.id));
  const decided = previous.filter((r) => r.status !== 'pendiente' && !freshIds.has(r.id));
  return [...fresh, ...decided].sort((a, b) => b.arrived_at.localeCompare(a.arrived_at) || a.id - b.id);
}

/** Merges the invoices by arrival date without changing the order of the tasks. */
export function mergeByArrival<T extends { arrived_at: string }>(tasks: readonly T[], invoices: readonly T[]): T[] {
  const time = (row: T) => new Date(row.arrived_at).getTime() || 0;
  const merged: T[] = [];
  let next = 0;
  for (const task of tasks) {
    while (next < invoices.length && time(invoices[next]) > time(task)) merged.push(invoices[next++]);
    merged.push(task);
  }
  return merged.concat(invoices.slice(next));
}

/** Colombia wall time written as UTC, the format of the dates of the tasks. */
export function dbNow(at: Date = new Date()): string {
  return new Date(at.getTime() + BOGOTA_OFFSET_MS).toISOString();
}
