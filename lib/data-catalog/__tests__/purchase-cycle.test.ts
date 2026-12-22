import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import {
  buildCyclePaths,
  chainRows,
  cycleLoadFrom,
  cyclePaths,
  daysBetween,
  fromMirror,
  hoursBetween,
  MIRROR_KINDS,
  NO_RECORD,
  parseInvoiceApproval,
  parseOrderApproval,
  purchaseCycleRows,
  rewrittenEntries,
  toMirror,
  unifyPeople,
  type ChainRow,
  type CycleHeader,
  type CycleInput,
  type CycleLineRow,
  type MirrorDoc,
} from '../purchase-cycle';
import { familyColumnNames } from '../sap-documents';
import { historyFrom, localDay, refreshPurchaseCycle, type CycleStore, type CycleSyncState } from '../purchase-cycle-job';
import { CHAIN_COLUMNS } from '../purchase-cycle-columns';
import { buildCatalogSource, type CatalogCycleDeps, type CatalogSapDeps } from '../source-factory';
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
const rowsOf = (input: CycleInput, window = WINDOW) => purchaseCycleRows(chainRows(buildCyclePaths(input, 3)), COMPANY, window);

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
    const empty = [{ Requester: null }];
    unifyPeople(empty);
    expect(empty).toEqual([{ Requester: null }]);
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

  const stored: Record<number, ChainRow[]> = { 3: chainRows(buildCyclePaths(chain(), 3)), 8: [] };

  function make() {
    const getAll = vi.fn();
    const read = vi.fn<CatalogCycleDeps['read']>(async (ids) => ids.filter((i) => stored[i]).map((i) => ({ companyId: i, refreshedAt: new Date('2026-12-22T14:15:00Z'), rows: stored[i] })));
    const sap: CatalogSapDeps = { enabled: true, companies: async () => [{ id: 1, name: 'FARMA' }, { id: 3, name: 'OLP' }, { id: 8, name: 'GSS' }], getAll };
    const config = checkSourceConfig(seededConfig('2026-12-22-data-catalog-purchase-cycle-TEST.sql'), columns).config;
    const built = buildCatalogSource(config, new Set(columns.map((c) => c.toLowerCase())), { exec: vi.fn(), departmentsOf: async () => [], sap, cycle: { read }, now: () => new Date('2026-12-22T15:00:00Z') });
    return { built, getAll, read, entry: baseCatalogEntry(entry, built) };
  }

  it('the TEST and PROD seeds are valid against the columns of the family and declare the same fields', () => {
    const test = seededConfig('2026-12-22-data-catalog-purchase-cycle-TEST.sql');
    const check = checkSourceConfig(test, columns);
    expect(check.errors).toEqual([]);
    expect(check.warnings).toEqual([]);
    expect(test.fields).toHaveLength(51);
    expect(seededConfig('2026-12-22-data-catalog-purchase-cycle-PROD.sql').fields).toEqual(test.fields);
  });

  it('company isolation: only the companies of the viewer are asked for, and SAP is never read', async () => {
    const { built, getAll, read, entry: e } = make();
    const load = (ids: number[]) => built.definition.loadFacts!(viewer(ids), { window, lines: false }, e, undefined as never);
    const mine = await load([3]);
    expect(mine.facts).toHaveLength(3);
    expect(mine.refreshedAt).toBe(Date.parse('2026-12-22T14:15:00Z'));
    expect(mine.facts[0].freshness).toBe('OLP: 2026-12-22 09:15');
    expect((await load([8])).facts).toEqual([]);
    expect((await load([])).facts).toEqual([]);
    expect(read.mock.calls.map((c) => c[0])).toEqual([[3], [8], []]);
    // Rows of another company returned by mistake are dropped.
    read.mockResolvedValueOnce([{ companyId: 3, refreshedAt: new Date(), rows: stored[3] }, { companyId: 8, refreshedAt: new Date(), rows: [] }]);
    expect((await load([8])).facts).toEqual([]);
    expect(getAll).not.toHaveBeenCalled();
    // Never loaded through SAP slices, so it does not count in the load guard of a page.
    expect(await built.definition.companySlices!(viewer([3]), e, undefined as never)).toBeNull();
  });

  it('a company without its first run marks the result as partial; none at all is an error', async () => {
    const { built, entry: e } = make();
    expect((await built.definition.loadFacts!(viewer([1, 3]), { window, lines: false }, e, undefined as never)).truncated).toBe(true);
    await expect(built.definition.loadFacts!(viewer([1]), { window, lines: false }, e, undefined as never)).rejects.toThrow(/preparando/);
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

describe('purchase cycle: background refresh', () => {
  const names = Object.keys(EMPTY) as Array<keyof CycleInput>;

  /** In-memory store with the same contract as the SQL one. */
  function memoryStore() {
    const docs = new Map<string, MirrorDoc>();
    const chains = new Map<string, ChainRow>();
    const states = new Map<number, CycleSyncState>();
    const leases = new Set<number>();
    const errors: string[] = [];
    const store: CycleStore = {
      async acquire(id) {
        if (leases.has(id)) return null;
        leases.add(id);
        return { ...(states.get(id) ?? { sapDatabase: null, cursorDay: null, lastPayment: 0 }) };
      },
      async clear(id) {
        for (const k of [...docs.keys()]) if (k.startsWith(`${id}|`)) docs.delete(k);
        states.delete(id);
      },
      async upsertDocuments(id, list) {
        let n = 0;
        for (const d of list) {
          const key = `${id}|${d.kind}|${d.entry}`;
          if (docs.get(key)?.payload === d.payload) continue;
          docs.set(key, d);
          n += 1;
        }
        return n;
      },
      async pruneDocuments(id, kind, entries) {
        const gone = [...docs].filter(([k, d]) => k.startsWith(`${id}|${kind}|`) && !entries.includes(d.entry));
        gone.forEach(([k]) => docs.delete(k));
        return gone.length;
      },
      readDocuments: async (id) => [...docs].filter(([k]) => k.startsWith(`${id}|`)).map(([, d]) => d),
      async replaceChains(id, rows) {
        chains.clear();
        rows.forEach((r) => chains.set(`${id}|${r.ChainKey}`, r));
        return rows.length;
      },
      async finish(id, _owner, state) {
        states.set(id, state);
        leases.delete(id);
      },
      async fail(id, _owner, error) {
        leases.delete(id);
        errors.push(error);
      },
    };
    return { store, docs, chains, states, leases, errors };
  }

  function job(source: () => CycleInput, database = 'DB_A') {
    const memory = memoryStore();
    const paths: string[] = [];
    let broken = '';
    const deps = {
      store: memory.store,
      companies: async () => [{ id: 3, name: 'OLP', database }],
      getAll: (async (_id: number, path: string) => {
        paths.push(path);
        if (broken && path.includes(broken)) throw new Error('SAP down');
        const loadFrom = cycleLoadFrom(historyFrom('2026-12-22'));
        const state = memory.states.get(3);
        const all = [cyclePaths(loadFrom), ...(state ? [cyclePaths(loadFrom, { since: '2026-12-21', lastPayment: state.lastPayment })] : [])];
        const name = names.find((n) => all.some((p) => p[n] === path))!;
        return source()[name];
      }) as never,
      seal: (t: string) => `#${t.length}`,
      owner: 'test',
      now: () => new Date('2026-12-22T15:00:00Z'),
    };
    return { ...memory, deps, paths, breakOn: (p: string) => (broken = p) };
  }

  it('calendar: Colombian day and 24 months of history', () => {
    expect(localDay(new Date('2026-12-23T03:00:00Z'))).toBe('2026-12-22');
    expect(historyFrom('2026-12-22')).toBe('2025-01-01');
  });

  it('the stored documents rebuild the same chains, without the free note of the approval', () => {
    const input = chain();
    // An invoice of a receipt that has no order.
    input.receipts.push({ DocEntry: 41, DocNum: 741, ...at('2026-12-05', '08:00') });
    input.receiptLines.push(line('PurchaseDeliveryNotes', 41, -1, 0));
    input.invoices.push({ DocEntry: 32, DocNum: 832, ...at('2026-12-06', '08:00') });
    input.invoiceLines.push(line('PurchaseInvoices', 32, 20, 41));
    expect(buildCyclePaths(input, 3)).toHaveLength(4);
    const docs = MIRROR_KINDS.flatMap((k) => toMirror(k.kind, input[k.kind], k.lines ? input[k.lines] : [], (t) => `#${t.length}`));
    expect(JSON.stringify(docs)).not.toContain('ok: total');
    expect(chainRows(buildCyclePaths(fromMirror(docs), 3))).toEqual(chainRows(buildCyclePaths(input, 3)));
  });

  it('first run is full, the next one only asks for changes, and equal data writes nothing', async () => {
    const j = job(chain);
    const [first] = await refreshPurchaseCycle(j.deps);
    expect(first).toMatchObject({ status: 'ok', stats: { mode: 'full', chains: 3 } });
    expect(j.paths.every((p) => !p.includes('UpdateDate ge'))).toBe(true);
    expect(j.states.get(3)).toEqual({ sapDatabase: 'DB_A', cursorDay: '2026-12-22', lastPayment: 62 });
    j.paths.length = 0;
    const [second] = await refreshPurchaseCycle(j.deps);
    expect(second.stats).toMatchObject({ mode: 'incremental', changedDocuments: 0, changedChains: 0 });
    expect(j.paths.filter((p) => !p.startsWith('VendorPayments')).every((p) => p.includes("UpdateDate ge '2026-12-21'"))).toBe(true);
    expect(j.paths.find((p) => p.startsWith('VendorPayments'))).toContain('DocEntry gt 62');
  });

  it('an interrupted run keeps the cursor and the previous rows, and the next one repeats it', async () => {
    const j = job(chain);
    await refreshPurchaseCycle(j.deps);
    const cursor = j.states.get(3);
    j.breakOn('PurchaseInvoices?');
    const [r] = await refreshPurchaseCycle(j.deps);
    expect(r).toMatchObject({ status: 'error', error: 'SAP down' });
    expect(j.states.get(3)).toBe(cursor);
    expect(j.chains.size).toBe(3);
    j.breakOn('');
    expect((await refreshPurchaseCycle(j.deps))[0].status).toBe('ok');
  });

  it('a full run removes deleted drafts; another SAP database starts clean; a busy company is skipped', async () => {
    let input = chain();
    const j = job(() => input);
    input.orderDrafts.push({ DocEntry: 9, DocNum: 9, ...at('2026-12-05', '08:00'), U_SEND_State: 'B' });
    await refreshPurchaseCycle(j.deps);
    expect(j.chains.size).toBe(4);
    input = chain();
    await refreshPurchaseCycle(j.deps, { mode: 'full' });
    expect(j.chains.size).toBe(3);
    const other = await refreshPurchaseCycle({ ...j.deps, companies: async () => [{ id: 3, name: 'OLP', database: 'DB_B' }] });
    expect(other[0].stats?.mode).toBe('full');
    j.leases.add(3);
    expect((await refreshPurchaseCycle(j.deps))[0].status).toBe('busy');
  });

  it('the stored columns, the chain rows and the DDL are the same set', () => {
    const row = chainRows(buildCyclePaths(chain(), 3))[0];
    expect(CHAIN_COLUMNS.map((c) => c.name).sort()).toEqual(Object.keys(row).sort());
    for (const file of ['TEST', 'PROD']) {
      const ddl = readFileSync(`prisma/manual/2026-12-22-purchase-cycle-snapshot-${file}.sql`, 'utf8');
      for (const c of CHAIN_COLUMNS) expect(ddl).toContain(` ${c.column} `.trimStart());
    }
  });
});
