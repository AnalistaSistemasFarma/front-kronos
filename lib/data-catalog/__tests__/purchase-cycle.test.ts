import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  buildCyclePaths,
  cycleLoadFrom,
  cyclePaths,
  daysBetween,
  hoursBetween,
  NO_RECORD,
  parseInvoiceApproval,
  parseOrderApproval,
  purchaseCycleRows,
  rewrittenEntries,
  unifyPeople,
  type CycleHeader,
  type CycleInput,
  type CycleLineRow,
} from '../purchase-cycle';
import { familyColumnNames } from '../sap-documents';
import { buildCatalogSource, clearCycleCache, type CatalogSapDeps } from '../source-factory';
import { baseCatalogEntry } from '../entry';
import { checkSourceConfig } from '../validate';
import { aggregate, effectiveModel, isMissing, pivot } from '../../my-dashboards/model';
import type { CatalogEntry, Viewer } from '../../my-dashboards/types';
import type { CatalogField, CatalogSourceConfig } from '../types';

const EMPTY: CycleInput = {
  requestDrafts: [], orderDrafts: [], orderDraftLines: [], invoiceDrafts: [], invoiceDraftLines: [], requests: [], orders: [], orderLines: [],
  receipts: [], receiptLines: [], invoices: [], invoiceLines: [], creditNotes: [], creditNoteLines: [], payments: [],
};
const at = (day: string, time: string) => ({ CreationDate: `${day}T00:00:00Z`, DocTime: `${time}:00` });
const line = (entity: string, DocEntry: number, BaseType: number, BaseEntry: number, LineNum = 0): CycleLineRow => ({ [entity]: { DocEntry }, [`${entity}/DocumentLines`]: { LineNum, BaseType, BaseEntry } });
const PR = 1470000113;

/** Request 10 -> orders 20 and 21; order 20 -> invoices 30 and 31. All through SAPSEND. */
function chain(): CycleInput {
  const requestDraft: CycleHeader = { DocEntry: 1, DocNum: 901, ...at('2026-12-01', '08:00'), U_SEND_State: 'A', U_SEND_SolCom: '10', U_SEND_UserName: 'Requester One' };
  const orderDraft = (DocEntry: number, firm: number, time: string, approved: string): CycleHeader => ({
    DocEntry, DocNum: 900 + DocEntry, ...at('2026-12-02', time), U_SEND_State: 'A', U_SEND_OrdCom: String(firm), RequesterName: 'Buyer One', U_SEND_TraAproAE: `Autorizado por Approver One el ${approved}`, CardName: 'Supplier One',
  });
  const invoiceDraft = (DocEntry: number, note: string): CycleHeader => ({ DocEntry, DocNum: 900 + DocEntry, ...at('2026-12-09', '08:00'), DocumentStatus: 'bost_Close', U_SEND_State: 'A', CardCode: 'P1', NumAtCard: `FE${DocEntry}`, U_SEND_Transability: note });
  return {
    ...EMPTY,
    requestDrafts: [requestDraft],
    requests: [{ DocEntry: 10, DocNum: 510, ...at('2026-12-01', '18:30'), U_SEND_SolCom: '10', U_SEND_UserName: 'Requester One' }],
    orderDrafts: [orderDraft(2, 620, '08:30', '2026-12-02 10:30:15'), orderDraft(3, 621, '09:30', '2026-12-03 09:30:00')],
    orders: [
      { DocEntry: 20, DocNum: 620, ...at('2026-12-02', '10:30'), CardName: 'Supplier One' },
      { DocEntry: 21, DocNum: 621, ...at('2026-12-03', '09:30'), CardName: 'Supplier One' },
    ],
    orderLines: [line('PurchaseOrders', 20, PR, 10), line('PurchaseOrders', 20, PR, 10, 1), line('PurchaseOrders', 21, PR, 10)],
    receipts: [{ DocEntry: 40, DocNum: 740, ...at('2026-12-04', '10:30') }],
    receiptLines: [line('PurchaseDeliveryNotes', 40, 22, 20)],
    invoiceDrafts: [invoiceDraft(4, '2026-12-10 2:00:05 p.m. Approver Two: ok: total'), invoiceDraft(5, '2026-12-09 12:15:00 p.m. Approver Two: ok')],
    invoices: [
      // Through the goods receipt, and straight from the order.
      { DocEntry: 30, DocNum: 830, ...at('2026-12-11', '14:00'), CardCode: 'P1', CardName: 'Supplier One', NumAtCard: 'FE4', U_SEND_Transability: '2026-12-10 2:00:05 p.m. Approver Two: ok: total' },
      { DocEntry: 31, DocNum: 831, ...at('2026-12-12', '14:00'), CardCode: 'P1', CardName: 'Supplier One', NumAtCard: 'FE5' },
    ],
    invoiceLines: [line('PurchaseInvoices', 30, 20, 40), line('PurchaseInvoices', 31, 22, 20)],
    creditNotes: [{ DocEntry: 50, DocNum: 950, ...at('2026-12-15', '09:00') }],
    creditNoteLines: [line('PurchaseCreditNotes', 50, 18, 31)],
    payments: [
      { DocEntry: 60, DocNum: 960, DocDate: '2026-12-20T00:00:00Z', Cancelled: 'tNO', PaymentInvoices: [{ DocEntry: 30, InvoiceType: 'it_PurchaseInvoice' }] },
      { DocEntry: 61, DocNum: 961, DocDate: '2026-12-16T00:00:00Z', Cancelled: 'tNO', PaymentInvoices: [{ DocEntry: 30, InvoiceType: 'it_PurchaseInvoice' }, { DocEntry: 31, InvoiceType: 'it_JournalEntry' }] },
      { DocEntry: 62, DocNum: 962, DocDate: '2026-12-13T00:00:00Z', Cancelled: 'tYES', PaymentInvoices: [{ DocEntry: 30, InvoiceType: 'it_PurchaseInvoice' }] },
    ],
  };
}
const WINDOW = { from: '2026-12-01', to: '2026-12-22' };
const COMPANY = { id: 3, name: 'OLP' };
const rowsOf = (input: CycleInput, window = WINDOW) => purchaseCycleRows(buildCyclePaths(input, 3), COMPANY, window);

describe('purchase cycle: timestamps written by SAPSEND', () => {
  it('order approval text: person and timestamp', () => {
    expect(parseOrderApproval('Autorizado por Ana del Río el 2026-12-21 11:54:14')).toEqual({ at: '2026-12-21 11:54', by: 'Ana del Río' });
    expect(parseOrderApproval('Autorizado por Ana')).toBeNull();
    expect(parseOrderApproval(null)).toBeNull();
  });
  it('invoice approval text: 12-hour clock, and the note never leaves the parser', () => {
    expect(parseInvoiceApproval('2026-12-22 7:16:36 a.m. Ana: private note')).toEqual({ at: '2026-12-22 07:16', by: 'Ana' });
    expect(parseInvoiceApproval('2026-12-22 12:05:00 p.m. Ana: x')?.at).toBe('2026-12-22 12:05');
    expect(parseInvoiceApproval('2026-12-22 12:05:00 a.m. Ana: x')?.at).toBe('2026-12-22 00:05');
    expect(parseInvoiceApproval('approved by phone')).toBeNull();
  });
  it('durations: small negative = clock difference, large negative = no duration, business days skip weekends', () => {
    expect(hoursBetween('2026-12-01 08:00', '2026-12-01 18:30')).toBe(10.5);
    expect(hoursBetween('2026-12-01 08:27', '2026-12-01 08:00')).toBe(0);
    expect(hoursBetween('2026-12-02 08:00', '2026-12-01 08:00')).toBeNull();
    expect(hoursBetween(null, '2026-12-01 08:00')).toBeNull();
    expect(daysBetween('2026-12-04 08:00', '2026-12-07 08:00')).toBe(1);
    expect(daysBetween('2026-12-11 14:00', '2026-12-10')).toBeNull();
  });
  it('people: spellings that differ only in case or accents are one person', () => {
    const row = (Requester: string) => ({ Requester, Buyer: NO_RECORD, OrderApprover: NO_RECORD, InvoiceApprover: NO_RECORD });
    const rows = [row('Ana Beltrán'), row('Ana beltran'), row('Ana Beltrán'), row('Ana Beltrones')];
    unifyPeople(rows);
    expect(rows.map((r) => r.Requester)).toEqual(['Ana Beltrán', 'Ana Beltrán', 'Ana Beltrán', 'Ana Beltrones']);
  });
  it('reads: validated dates, $orderby in every path, GET entities only', () => {
    expect(cycleLoadFrom('2026-12-01')).toBe('2026-08-31');
    for (const path of Object.values(cyclePaths('2026-08-31'))) expect(path).toMatch(/&\$orderby=/);
    expect(() => cyclePaths("2026-01-01' or 1 eq 1")).toThrow();
    expect(() => cycleLoadFrom('x')).toThrow();
  });
});

describe('purchase cycle: one row per request › order › invoice', () => {
  const rows = rowsOf(chain());
  const by = (label: string) => rows.find((r) => String(r.InvoiceLabel).startsWith(label))!;

  it('one-to-many: two invoices of an order and a second order without invoice', () => {
    expect(rows.map((r) => r.ChainLabel).sort()).toEqual(['SC 510 › OC 620 › F 830 (FE4)', 'SC 510 › OC 620 › F 831 (FE5)', 'SC 510 › OC 621']);
    expect(rows.map((r) => r.CurrentStep).sort()).toEqual(['Factura contabilizada sin pago', 'Orden sin factura', 'Pagada']);
    expect(new Set(rows.map((r) => r.ChainDate))).toEqual(new Set(['2026-12-01']));
  });
  it('every document is measured exactly once', () => {
    const values = (k: string) => rows.map((r) => r[k]).filter((v) => v !== null);
    expect(values('RequestApprovalHours')).toEqual([10.5]);
    expect(values('OrderApprovalHours').sort()).toEqual([2, 24]);
    expect(values('InvoiceApprovalHours')).toHaveLength(2);
    expect(values('OrderToReceiptHours')).toEqual([48]);
  });
  it('step timestamps, people, first payment and credit note', () => {
    expect(by('F 830')).toMatchObject({
      Requester: 'Requester One', Buyer: 'Buyer One', OrderApprover: 'Approver One', InvoiceApprover: 'Approver Two', Origin: 'SAPSEND',
      RequestCreatedAt: '2026-12-01 08:00', RequestAuthorizedAt: '2026-12-01 18:30', OrderCreatedAt: '2026-12-02 08:30', OrderAuthorizedAt: '2026-12-02 10:30',
      ReceivedAt: '2026-12-04 10:30', InvoiceCreatedAt: '2026-12-09 08:00', InvoiceAuthorizedAt: '2026-12-10 14:00', InvoicePostedAt: '2026-12-11 14:00',
      PaidAt: '2026-12-16', PaymentLabel: 'PE 961', InvoiceApprovalHours: 30, InvoicePostingHours: 24, FullCycleHours: 246, CreditNoteAt: NO_RECORD,
    });
    expect(by('F 831')).toMatchObject({ PaidAt: NO_RECORD, RequestToPaymentDays: null, CreditNoteLabel: 'NC 950', CreditNoteAt: '2026-12-15 09:00' });
  });
  it('an order built from several requests uses the earliest; the other keeps its own row', () => {
    const input = chain();
    input.requests.push({ DocEntry: 11, DocNum: 511, ...at('2026-12-01', '19:00'), U_SEND_SolCom: '11' });
    input.requestDrafts.push({ DocEntry: 6, ...at('2026-12-01', '18:50'), U_SEND_State: 'A', U_SEND_SolCom: '11' });
    input.orderLines.push(line('PurchaseOrders', 21, PR, 11, 1));
    const out = rowsOf(input);
    expect(out.filter((r) => String(r.OrderLabel) === 'OC 621').map((r) => r.RequestLabel)).toEqual(['SC 510']);
    expect(out.find((r) => r.RequestLabel === 'SC 511')).toMatchObject({ OrderLabel: NO_RECORD, RequestApprovalHours: 0.17 });
  });
  it('an unknown step is never estimated', () => {
    const input = chain();
    input.requestDrafts = [];
    input.requests[0].U_SEND_SolCom = null; // created in SAP, without SAPSEND
    input.orderDrafts = [];
    const out = rowsOf(input).find((r) => r.OrderLabel === 'OC 621')!;
    expect(out).toMatchObject({ RequestCreatedAt: '2026-12-01 18:30', RequestAuthorizedAt: NO_RECORD, OrderAuthorizedAt: NO_RECORD, OrderCreatedAt: '2026-12-03 09:30', Origin: 'SAP directo', RequestApprovalHours: null, OrderApprovalHours: null });
  });
  it('a firm order whose creation day SAP rewrote keeps the authorization text', () => {
    const input = chain();
    input.orders[0] = { ...input.orders[0], ...at('2026-12-18', '10:30') };
    expect(rewrittenEntries(input.orders)).toEqual(new Set([20]));
    expect(rowsOf(input).find((r) => r.OrderLabel === 'OC 620')).toMatchObject({ OrderAuthorizedAt: '2026-12-02 10:30' });
    input.orderDrafts = [];
    expect(rowsOf(input).find((r) => r.OrderLabel === 'OC 620')).toMatchObject({ OrderCreatedAt: NO_RECORD });
  });
  it('an authorized draft without U_SEND_SolCom pairs only when the match is unique', () => {
    const input = chain();
    input.requestDrafts[0] = { ...input.requestDrafts[0], U_SEND_SolCom: null, UpdateDate: '2026-12-01T00:00:00Z', UpdateTime: '18:30:40' };
    expect(rowsOf(input)[0].RequestCreatedAt).toBe('2026-12-01 08:00');
    input.requestDrafts.push({ ...input.requestDrafts[0], DocEntry: 7 });
    expect(rowsOf(input)[0]).toMatchObject({ RequestCreatedAt: NO_RECORD, RequestAuthorizedAt: '2026-12-01 18:30' });
  });
  it('an invoice posted before the authorization of a draft is not paired with it', () => {
    const input = chain();
    input.invoices[1] = { ...input.invoices[1], ...at('2026-12-09', '08:30') };
    expect(rowsOf(input).find((r) => String(r.InvoiceLabel).startsWith('F 831'))).toMatchObject({ InvoiceCreatedAt: '2026-12-09 08:30', InvoiceAuthorizedAt: NO_RECORD, InvoicePostingHours: null });
  });
  it('pending and rejected drafts show their step; deleted drafts and SAP reversals do not', () => {
    const input: CycleInput = {
      ...EMPTY,
      requestDrafts: ['LA', 'NAD', 'B', 'ENC', null].map((s, i) => ({ DocEntry: i + 1, DocNum: i + 1, ...at('2026-12-01', '08:00'), U_SEND_State: s })),
      orderDrafts: [{ DocEntry: 8, DocNum: 8, ...at('2026-12-02', '08:00'), U_SEND_State: 'LA' }],
      invoiceDrafts: [{ DocEntry: 9, DocNum: 9, ...at('2026-12-03', '08:00'), U_SEND_State: 'A', DocumentStatus: 'bost_Open', U_SEND_Transability: '2026-12-03 9:00:00 a.m. Ana: ok' }],
      invoices: [{ DocEntry: 33, DocNum: 33, ...at('2026-12-04', '08:00') }],
      invoiceLines: [line('PurchaseInvoices', 33, 18, 32)],
    };
    expect(rowsOf(input).map((r) => r.CurrentStep).sort()).toEqual(['Factura autorizada sin contabilizar', 'Orden por autorizar', 'Solicitud en borrador', 'Solicitud en cotización', 'Solicitud por autorizar', 'Solicitud rechazada']);
  });
  it('a chain older than the documents read, or outside the window, is left out', () => {
    const input = chain();
    input.orderLines = [line('PurchaseOrders', 20, PR, 5), line('PurchaseOrders', 21, PR, 10)];
    expect(rowsOf(input).map((r) => r.OrderLabel)).toEqual(['OC 621']);
    expect(rowsOf(chain(), { from: '2026-12-02', to: '2026-12-22' })).toEqual([]);
  });
});

/** Catalog configuration read from the seed script, so the script and the code cannot drift apart. */
function seededConfig(file: string): CatalogSourceConfig {
  const sql = readFileSync(`prisma/manual/${file}`, 'utf8');
  const block = sql.slice(sql.indexOf('INSERT INTO @fields VALUES'), sql.indexOf('BEGIN TRANSACTION;'));
  const fields = [...block.matchAll(/^ {2}\((.+)\)[,;]$/gm)].map((m, i): CatalogField => {
    const v: Array<string | number | null> = [...m[1].matchAll(/N'((?:[^']|'')*)'|(NULL)|(\d+)/g)].map((x) => x[1] ?? (x[2] ? null : Number(x[3])));
    const hierarchy = v[11] ? String(v[11]).split(':') : null;
    return {
      id: i + 1, columnName: String(v[0]), derivation: null, key: String(v[1]), label: String(v[2]), kind: v[3] as CatalogField['kind'], dataType: v[4] as CatalogField['dataType'],
      allowedAggs: (v[5] ? String(v[5]).split(',') : []) as CatalogField['allowedAggs'], defaultAgg: v[6] as CatalogField['defaultAgg'], sensitivity: v[7] as CatalogField['sensitivity'],
      filterable: v[8] === 1, groupable: v[9] === 1, list: v[10] === 1, hierarchies: hierarchy ? [{ key: hierarchy[0], level: Number(hierarchy[1]) }] : [], format: v[12] as CatalogField['format'], sortOrder: Number(v[13]),
    };
  });
  return {
    sourceId: 9, key: 'purchase_cycle', label: 'Ciclo de compras', originType: 'sap_documents', connection: 'sap_sl', object: 'purchase_cycle', dateColumn: 'ChainDate', maxLookbackMonths: 24, maxFacts: 1000,
    maxRows: 500, summaryLabel: 'Cadenas de compra', overrideCode: false, version: 1, active: true, fields, rules: [{ id: 1, type: 'company', key: null, columnName: 'CompanyId', mapping: {} }],
  };
}

describe('purchase_cycle through the catalog', () => {
  const entry: CatalogEntry = { id: 9, key: 'purchase_cycle', label: '', description: null, ownerArea: '', companyScope: 'viewer', companyId: null, allowedColumns: [], excludedColumns: [], rowFilter: 'catalog', maxRows: 500, active: true };
  const viewer = (companyIds: number[]): Viewer => ({ userId: `u-${companyIds.join('-')}`, email: 'v@example.com', role: null, companyIds });
  const window = { from: '2026-12-01', to: '2026-12-22' };
  const columns = familyColumnNames('purchase_cycle');

  function make(maxFacts = 1000) {
    const names = Object.entries(cyclePaths(cycleLoadFrom(window.from)));
    const getAll = vi.fn(async (companyId: number, path: string) => {
      const name = names.find(([, p]) => p === path)?.[0] as keyof CycleInput;
      return companyId === 3 ? chain()[name] : [];
    });
    const sap: CatalogSapDeps = { enabled: true, companies: async () => [{ id: 1, name: 'FARMA' }, { id: 3, name: 'OLP' }, { id: 8, name: 'GSS' }], getAll: getAll as unknown as CatalogSapDeps['getAll'] };
    const config = checkSourceConfig({ ...seededConfig('2026-12-22-data-catalog-purchase-cycle-TEST.sql'), maxFacts }, columns).config;
    const built = buildCatalogSource(config, new Set(columns.map((c) => c.toLowerCase())), { exec: vi.fn(), departmentsOf: async () => [], sap, now: () => new Date('2026-12-22T15:00:00Z') });
    return { built, getAll, entry: baseCatalogEntry(entry, built) };
  }
  beforeEach(() => clearCycleCache());

  it('the TEST and PROD seeds are valid against the columns of the family and declare the same fields', () => {
    const test = seededConfig('2026-12-22-data-catalog-purchase-cycle-TEST.sql');
    const check = checkSourceConfig(test, columns);
    expect(check.errors).toEqual([]);
    expect(check.warnings).toEqual([]);
    expect(test.fields).toHaveLength(46);
    expect(seededConfig('2026-12-22-data-catalog-purchase-cycle-PROD.sql').fields).toEqual(test.fields);
  });

  it('company isolation: a company of another viewer is never read nor served from the shared cache', async () => {
    const { built, getAll, entry: e } = make();
    const mine = await built.definition.loadFacts!(viewer([3]), { window, lines: false }, e, undefined as never);
    expect(mine.facts).toHaveLength(3);
    expect(new Set(getAll.mock.calls.map((c) => c[0]))).toEqual(new Set([3]));
    const reads = getAll.mock.calls.length;
    const other = await built.definition.loadFacts!(viewer([8]), { window, lines: false }, e, undefined as never);
    expect(other.facts).toEqual([]);
    expect(getAll.mock.calls.slice(reads).every((c) => c[0] === 8)).toBe(true);
    expect((await built.definition.loadFacts!(viewer([]), { window, lines: false }, e, undefined as never)).facts).toEqual([]);
    // Same company again: served from the cache, without new reads.
    const before = getAll.mock.calls.length;
    await built.definition.loadFacts!(viewer([3]), { window, lines: false }, e, undefined as never);
    expect(getAll.mock.calls.length).toBe(before);
  });

  it('a cut read is an error, not a set of false missing steps, and is not cached', async () => {
    const { built, entry: e } = make(2);
    await expect(built.definition.loadFacts!(viewer([3]), { window, lines: false }, e, undefined as never)).rejects.toThrow(/Acorte las fechas/);
  });

  it('grouped views and pivot: a group without records is missing, not 0', async () => {
    const { built, entry: e } = make();
    const { facts } = await built.definition.loadFacts!(viewer([3]), { window, lines: false }, e, undefined as never);
    const model = effectiveModel(built.definition.model!, e.allowedColumns);
    const query = { groupBy: ['order'], filters: [], dateRange: null, limit: 10 };
    const r = aggregate(model, facts, { ...query, measures: [{ key: 'inv_approval_h', agg: 'median' }, { key: 'orders', agg: 'count' }] });
    const row = r.rows.find((x) => x.keys[0] === 'OC 621')!;
    expect(isMissing(row.values[0])).toBe(true);
    expect(row.values[1]).toBe(1);
    expect(r.rows[r.rows.length - 1]).toBe(row); // missing groups go last
    expect(r.totals[1]).toBe(2);
    const p = pivot(model, facts, { rows: 'step', columns: 'company', values: 'req_approval_h', agg: 'median' }, [], null, 10);
    expect(p.grandTotal).toBe(10.5);
    expect(p.rows.map((x) => x.key)).toEqual(['Orden sin factura', 'Factura contabilizada sin pago', 'Pagada']); // flow order
    expect(p.rows.filter((x) => isMissing(x.total))).toHaveLength(2);
  });
});
