/**
 * Electronic invoicing data (provider Facture, user fields U_HBT_*) of SAP invoices and
 * credit notes. PURE: builds the Service Layer path and turns the raw fields into what the
 * request detail shows (public viewer link and a readable status).
 *
 * Status mapping found in the SAP companies (2026-12-14, read only):
 *   U_HBT_EstadoCE 1 = "Pendiente", 2 = "Archivo XML generado", 3 = "Enviado", 4 = "Aprobado".
 *   U_HBT_DetalleEstado carries the same text, so it is used first; the code map is the fallback.
 *   U_HBT_ResCodigo R406 = "recibido y autorizado por la entidad tributaria" (DIAN), R410 =
 *   "entregado al comprador sin respuesta", R404 = "procesado por el proveedor tecnológico".
 *   U_HBT_EstadoDIAN (0, 1, 2) has no stable meaning in the data, so it is not shown.
 */

export type EInvoiceTone = 'success' | 'info' | 'warning' | 'neutral';

export interface ElectronicInvoice {
  /** Public viewer of the document (only https on facture.co), else null. */
  viewerUrl: string | null;
  /** Readable status, e.g. "Enviado". */
  electronicStatus: string | null;
  tone: EInvoiceTone;
  /** Long provider message, e.g. "Documento procesado por el proveedor tecnológico." */
  detail: string | null;
  sentAt: string | null;
  acceptedAt: string | null;
}

export type EInvoiceEntity = 'Invoices' | 'CreditNotes';

/** SAP user field names of the provider (external contract, kept as strings). */
export const EINVOICE_FIELD = {
  viewer: 'U_HBT_VisorPublico',
  statusText: 'U_HBT_DetalleEstado',
  statusCode: 'U_HBT_EstadoCE',
  resultCode: 'U_HBT_ResCodigo',
  resultText: 'U_HBT_ResDesLarga',
  sentAt: 'U_HBT_FechaEnvCE',
  acceptedAt: 'U_HBT_FechaAceCE',
} as const;

export const EINVOICE_FIELDS = Object.values(EINVOICE_FIELD);

const MAX_DOCS = 20;
const VIEWER_HOST = 'facture.co';

const STATUS_BY_CODE: Record<number, string> = {
  1: 'Pendiente',
  2: 'Archivo XML generado',
  3: 'Enviado',
  4: 'Aprobado',
};

/** Path that reads the e-invoice fields of the given documents, ordered by key. */
export function eInvoicePath(entity: EInvoiceEntity, docEntries: number[]): string | null {
  const ids = [...new Set(docEntries.filter((n) => Number.isInteger(n) && n > 0))].slice(0, MAX_DOCS);
  if (!ids.length) return null;
  const filter = ids.map((id) => `DocEntry eq ${id}`).join(' or ');
  return `${entity}?$select=DocEntry,${EINVOICE_FIELDS.join(',')}&$filter=${filter}&$orderby=DocEntry`;
}

/** Allow list: only https links whose host is facture.co or a subdomain of it. */
export function safeViewerUrl(raw: unknown): string | null {
  if (typeof raw !== 'string' || !raw.trim()) return null;
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' || url.username || url.password) return null;
  const host = url.hostname.toLowerCase();
  if (host !== VIEWER_HOST && !host.endsWith(`.${VIEWER_HOST}`)) return null;
  return url.toString();
}

const text = (v: unknown, max: number): string | null => {
  if (v == null) return null;
  const s = String(v).replace(/\s+/g, ' ').trim();
  return s ? s.slice(0, max) : null;
};

const day = (v: unknown): string | null => (v ? String(v).slice(0, 10) || null : null);

export function toElectronicInvoice(d: Record<string, unknown>): ElectronicInvoice | null {
  const F = EINVOICE_FIELD;
  const code = d[F.statusCode] == null ? null : Number(d[F.statusCode]);
  const resCode = text(d[F.resultCode], 10);
  let status = text(d[F.statusText], 60) ?? (code != null ? STATUS_BY_CODE[code] ?? null : null);
  let tone: EInvoiceTone = 'neutral';
  if (code === 4) tone = 'success';
  else if (code === 3) tone = 'info';
  else if (code === 1 || code === 2) tone = 'warning';
  if (resCode === 'R406') {
    status = 'Aprobado por la DIAN';
    tone = 'success';
  }
  const out: ElectronicInvoice = {
    viewerUrl: safeViewerUrl(d[F.viewer]),
    electronicStatus: status,
    tone,
    detail: text(d[F.resultText], 200),
    sentAt: day(d[F.sentAt]),
    acceptedAt: day(d[F.acceptedAt]),
  };
  return out.viewerUrl || out.electronicStatus || out.sentAt || out.acceptedAt ? out : null;
}

/** DocEntry -> e-invoice data, from the rows of eInvoicePath. */
export function collectElectronicInvoices(rows: Record<string, unknown>[]): Map<number, ElectronicInvoice> {
  const map = new Map<number, ElectronicInvoice>();
  for (const r of rows) {
    const id = Number(r.DocEntry);
    const e = id > 0 ? toElectronicInvoice(r) : null;
    if (e) map.set(id, e);
  }
  return map;
}
