export function normalizeInvoiceNumber(value: unknown): string {
  return String(value ?? '')
    .trim()
    .replace(/\s+/g, ' ')
    .toUpperCase();
}

export function longestDigitGroup(value: string): string | null {
  const groups = value.match(/\d+/g);
  if (!groups) return null;
  return groups.reduce((best, g) => (g.length > best.length ? g : best));
}

export interface DraftCandidate {
  DocEntry: number;
  CardCode?: string | null;
  NumAtCard?: string | null;
  U_SEND_State?: string | null;
  DocumentStatus?: string | null;
}

export interface InvoiceCandidate {
  DocEntry: number;
  DocNum?: number | null;
  CardCode?: string | null;
  NumAtCard?: string | null;
  CancelStatus?: string | null;
  DocumentStatus?: string | null;
}

export interface DuplicateInvoice {
  kind: 'draft' | 'invoice';
  number: number;
  state: string;
}

const OPEN_STATUSES = new Set(['bost_Open', 'O']);

export const isOpenDocument = (status: unknown) => OPEN_STATUSES.has(String(status ?? ''));

const DRAFT_STATE_LABELS: Record<string, string> = {
  LA: 'por autorizar',
  A: 'autorizada, pendiente de causar',
  B: 'borrador',
};

const sameCard = (a: unknown, b: string) =>
  String(a ?? '')
    .trim()
    .toUpperCase() === b.trim().toUpperCase();

export function pickDuplicate(
  drafts: DraftCandidate[],
  invoices: InvoiceCandidate[],
  cardCode: string,
  invoiceNumber: string
): DuplicateInvoice | null {
  const wanted = normalizeInvoiceNumber(invoiceNumber);
  if (!wanted) return null;
  const draft = drafts.find(
    (d) =>
      sameCard(d.CardCode, cardCode) &&
      isOpenDocument(d.DocumentStatus) &&
      d.U_SEND_State !== 'NAD' &&
      normalizeInvoiceNumber(d.NumAtCard) === wanted
  );
  if (draft) {
    const state = String(draft.U_SEND_State ?? '').trim();
    return { kind: 'draft', number: draft.DocEntry, state: DRAFT_STATE_LABELS[state] ?? (state || 'sin estado') };
  }
  const invoice = invoices.find(
    (i) => sameCard(i.CardCode, cardCode) && i.CancelStatus === 'csNo' && normalizeInvoiceNumber(i.NumAtCard) === wanted
  );
  if (invoice) {
    return {
      kind: 'invoice',
      number: Number(invoice.DocNum ?? invoice.DocEntry),
      state: isOpenDocument(invoice.DocumentStatus) ? 'factura abierta' : 'factura cerrada',
    };
  }
  return null;
}

export function duplicateMessage(invoiceNumber: string, duplicate: DuplicateInvoice): string {
  const where = duplicate.kind === 'draft' ? `borrador ${duplicate.number}` : `documento ${duplicate.number}`;
  return `La factura ${invoiceNumber.trim()} de este proveedor ya existe (${where}, estado ${duplicate.state}). No se creó nada.`;
}
