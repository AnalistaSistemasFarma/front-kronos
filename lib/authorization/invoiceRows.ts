/**
 * Supplier invoices (SAP drafts) shown as rows of the authorization list, next to the SynerLink tasks.
 * An invoice has no task: its row id is synthetic and negative, so it never matches a task id.
 */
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
  /** Null for the invoices of SAPSEND, which does not store the creator. */
  createdBy: string | null;
  assignedTo: string | null;
  /** Authorization type that opens the invoice to the user. */
  authorizationType: string;
  /** U_SEND_State. */
  state: string;
  /** Date, time, person and comment of the decision. */
  decisionTrace: string;
  /** Created by the user: it can be followed here, not decided. */
  own: boolean;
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
  invoice: InvoiceRef & { summary: string; own: boolean };
}

export function invoiceRowId({ companyId, docEntry }: InvoiceRef): number {
  return -(companyId * DOC_ENTRY_SPAN + docEntry);
}

const ROW_STATUS: Record<string, InvoiceAuthorizationRow['status']> = { A: 'autorizado', NAD: 'rechazado' };

/** Date and time at the start of the trace. SAPSEND writes them only when it authorizes. */
export function decisionDate(trace: string): string | null {
  const match = /^(\d{4}-\d{2}-\d{2}) (\d{1,2}):(\d{2}):(\d{2}) ([ap])\.?\s?m/i.exec(trace.trim());
  if (!match) return null;
  const [, date, hour, minute, second, half] = match;
  const hours = (Number(hour) % 12) + (half.toLowerCase() === 'p' ? 12 : 0);
  return `${date}T${String(hours).padStart(2, '0')}:${minute}:${second}.000Z`;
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
    type_authorization: item.authorizationType,
    task: null,
    requester: item.createdBy || '—',
    created_at: createdAt,
    arrived_at: createdAt,
    resolved_at: item.state in ROW_STATUS ? decisionDate(item.decisionTrace) : null,
    status: ROW_STATUS[item.state] ?? 'pendiente',
    resolution: null,
    invoice: {
      companyId: item.companyId,
      docEntry: item.docEntry,
      own: item.own,
      summary: [
        item.own && !(item.state in ROW_STATUS) ? 'Tú la creaste: la debe autorizar otra persona' : '',
        total,
        item.department,
        item.assignedTo ? `Asignada a ${item.assignedTo}` : '',
      ]
        .filter(Boolean)
        .join(' · '),
    },
  };
}

/** Fresh inbox plus the invoices decided in this visit that are too old for its history. */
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
