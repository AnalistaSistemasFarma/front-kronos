import { odataString } from '../purchases/drafts';
import { STATE_LABELS } from './states';

/**
 * «Ofertas de Ventas» board (SAPSEND app/process/quotations, menu /process/sells/salesoffers). Consultation only:
 * no create, bulk upload, bulk approve, duplicate or any action on the offer. PURE: builds the OData path and
 * projects rows. Lists, as SAPSEND:
 *  - «Por tramitar» (default) and one state: offer drafts (Drafts oOrders) open and not approved (U_SEND_State ne 'A');
 *  - «Ofertas abiertas con cantidades pendientes»: open quotations (Quotations);
 *  - «Ofertas marcadas en backorder»: open quotations with lines marked in backorder (U_SEND_backO contains B);
 *  - «Todas las ofertas»: all quotations.
 * Unlike SAPSEND it does not filter UserSign (that user does not exist in every company).
 */

export const OFFERS_PAGE = 50;
export const OFFER_STATES = ['B', 'AP', 'NAP', 'AE', 'AEDA', 'NADC', 'NADA'] as const;
/** in_process = SAPSEND «Por tramitar»; pending = open quotations with pending quantities; all = all quotations. */
export type OffersView = 'in_process' | 'pending' | 'backorder' | 'all' | (typeof OFFER_STATES)[number];
export const OFFERS_VIEWS: OffersView[] = ['in_process', ...OFFER_STATES, 'pending', 'backorder', 'all'];

export const OFFERS_VIEW_LABELS: Record<OffersView, string> = {
  in_process: 'Por tramitar',
  ...(Object.fromEntries(OFFER_STATES.map((s) => [s, (STATE_LABELS as Record<string, string>)[s]])) as Record<(typeof OFFER_STATES)[number], string>),
  pending: 'Ofertas abiertas y con cantidades pendientes',
  backorder: 'Ofertas marcadas en backorder',
  all: 'Todas las ofertas',
};

/** SAPSEND fields of the board header (only the ones the database has are selected). */
export const OFFER_SEND_FIELDS = ['U_SEND_State', 'U_SEND_InterComments'] as const;

export interface OffersFilters {
  q?: string;
  from?: string;
  to?: string;
  view?: OffersView;
  page?: number;
}

/** Drafts (offers in process) or Quotations (pending quantities, backorder, all). PURE. */
export function offersEntity(view: OffersView | undefined): 'Drafts' | 'Quotations' {
  return view === 'pending' || view === 'backorder' || view === 'all' ? 'Quotations' : 'Drafts';
}

const isDate = (v?: string) => Boolean(v && /^\d{4}-\d{2}-\d{2}$/.test(v));

export function offersFilter(f: OffersFilters): string {
  const view = f.view ?? 'in_process';
  const parts: string[] = [];
  if (offersEntity(view) === 'Drafts') {
    parts.push("DocObjectCode eq 'oOrders'", "DocumentStatus eq 'bost_Open'");
    parts.push(view === 'in_process' ? "U_SEND_State ne 'A'" : `U_SEND_State eq '${view}'`);
  } else if (view !== 'all') {
    parts.push("DocumentStatus eq 'bost_Open'");
  }
  const q = (f.q ?? '').trim();
  if (q) {
    const t = odataString(q);
    const num = /^\d{1,9}$/.test(q) ? ` or DocNum eq ${Number(q)}` : '';
    parts.push(`(contains(CardCode,${t}) or contains(CardName,${t}) or contains(NumAtCard,${t})${num})`);
  }
  if (isDate(f.from)) parts.push(`DocDate ge '${f.from}'`);
  if (isDate(f.to)) parts.push(`DocDate le '${f.to}'`);
  return parts.join(' and ');
}

/** Board path. The backorder view also reads the lines (to keep only quotations with backorder lines). PURE. */
export function offersPath(f: OffersFilters, sendFields: readonly string[]): string {
  const view = f.view ?? 'in_process';
  const select = [
    'DocEntry', 'DocNum', 'DocDate', 'CreationDate', 'DocDueDate', 'CardCode', 'CardName', 'NumAtCard', 'Comments', 'DocTotal', 'DocCurrency', 'DocumentStatus',
    ...sendFields, ...(view === 'backorder' ? ['DocumentLines'] : []),
  ];
  const skip = Math.max(0, Math.trunc(f.page ?? 0)) * OFFERS_PAGE;
  const filter = offersFilter(f);
  return `${offersEntity(view)}?$select=${select.join(',')}${filter ? `&$filter=${filter}` : ''}&$orderby=DocEntry desc&$top=${OFFERS_PAGE}&$skip=${skip}`;
}

export interface OfferRow {
  entity: 'Drafts' | 'Quotations';
  docEntry: number;
  docNum: number;
  createdOn: string;
  dueDate: string;
  cardCode: string;
  cardName: string;
  numAtCard: string;
  comments: string;
  interComments: string;
  total: number;
  currency: string;
  open: boolean;
  state: string | null;
  stateLabel: string;
  /** Lines marked in backorder (backorder view). */
  backorderLines: number;
}

const s = (v: unknown) => (v == null ? '' : String(v).trim());

/** Lines marked in backorder by SAPSEND (U_SEND_backO contains B). PURE. */
export function backorderLineCount(lines: unknown): number {
  return Array.isArray(lines) ? lines.filter((l) => s((l as Record<string, unknown>).U_SEND_backO).toUpperCase().includes('B')).length : 0;
}

export function toOfferRow(r: Record<string, unknown>, entity: 'Drafts' | 'Quotations'): OfferRow {
  const state = s(r.U_SEND_State) || null;
  return {
    entity,
    docEntry: Number(r.DocEntry),
    docNum: Number(r.DocNum ?? r.DocEntry),
    createdOn: s(r.CreationDate || r.DocDate).slice(0, 10),
    dueDate: s(r.DocDueDate).slice(0, 10),
    cardCode: s(r.CardCode),
    cardName: s(r.CardName),
    numAtCard: s(r.NumAtCard),
    comments: s(r.Comments),
    interComments: s(r.U_SEND_InterComments),
    total: Number(r.DocTotal ?? 0),
    currency: s(r.DocCurrency),
    open: s(r.DocumentStatus) !== 'bost_Close',
    state,
    stateLabel: state ? (STATE_LABELS as Record<string, string>)[state] ?? state : '',
    backorderLines: backorderLineCount(r.DocumentLines),
  };
}
