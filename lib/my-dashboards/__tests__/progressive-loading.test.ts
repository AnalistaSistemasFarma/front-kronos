import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { installCatalogSources } from '../../data-catalog/registry-layer';
import { buildCatalogSource, type CatalogSapDeps } from '../../data-catalog/source-factory';
import { entriesForViewer, baseCatalogEntry } from '../../data-catalog/entry';
import { familyColumnNames } from '../../data-catalog/sap-documents';
import { field, requestsConfig, VIEW_COLUMNS } from '../../data-catalog/__tests__/fixtures';
import { parsePageDefinition } from '../definition';
import { EMPTY_STATE, resolveInteractive, type DashboardEvent, type DashboardState, type InteractiveDeps } from '../interactive';
import { createSliceLoader, SliceLoadError, type LaneLease, type SliceContext, type SliceLoader, type SliceLoaderDeps, type SliceStore } from '../loading/slice-loader';
import { packFacts, sliceRef, unpackFacts, type StoredSlice } from '../loading/slices';
import type { AccessRule, CatalogEntry, Viewer } from '../types';

const TODAY = new Date('2026-12-22T15:00:00Z');
const COMPANIES = [
  { id: 1, name: 'Farma', lane: 'sap:a', backend: 'a|farma' },
  { id: 2, name: 'Ryan', lane: 'sap:a', backend: 'a|ryan' },
  { id: 3, name: 'Kelab', lane: 'sap:a', backend: 'a|kelab' },
];

const config = requestsConfig({
  key: 'purchase_orders',
  sourceId: 6,
  label: 'Órdenes de compra',
  originType: 'sap_documents',
  connection: 'sap_sl',
  object: 'purchase_orders',
  dateColumn: 'DocDate',
  maxFacts: 1000,
  overrideCode: false,
  fields: [
    field({ key: 'company', columnName: 'CompanyName', label: 'Empresa' }),
    field({ key: 'supplier', columnName: 'CardName', label: 'Proveedor' }),
    field({ key: 'documents', columnName: 'ActiveDocKey', label: 'Órdenes', kind: 'measure', dataType: 'text', allowedAggs: ['count'], defaultAgg: 'count', filterable: false, groupable: false, format: 'count' }),
    field({ key: 'unit_price', columnName: 'UnitPrice', label: 'Precio', kind: 'measure', dataType: 'number', allowedAggs: ['max'], defaultAgg: 'max', sensitivity: 'sensitive', filterable: false, groupable: false, format: 'money' }),
  ],
  rules: [{ id: 1, type: 'company', key: null, columnName: 'CompanyId', mapping: {} }],
});

/** One order per company and month of 2026; `behavior` lets a test make a company slow or broken. */
let behavior: (companyId: number, path: string) => Promise<void>;
let reads: Array<{ companyId: number; path: string }>;
let active: number;
let maxActive: number;

const sap: CatalogSapDeps = {
  enabled: true,
  companies: async () => COMPANIES,
  async getAll<T>(companyId: number, path: string): Promise<T[]> {
    reads.push({ companyId, path });
    active += 1;
    maxActive = Math.max(maxActive, active);
    try {
      await behavior(companyId, path);
    } finally {
      active -= 1;
    }
    if (path.startsWith('SalesPersons')) return [] as T[];
    const [, from, to] = /ge '([\d-]+)' and [^']*le '([\d-]+)'/.exec(path)!;
    const months = Array.from({ length: 12 }, (_, i) => `2026-${String(i + 1).padStart(2, '0')}-10`).filter((d) => d >= from && d <= to);
    if (path.startsWith('$crossjoin')) {
      return months.map((d) => ({ PurchaseOrders: { DocEntry: companyId * 100 + Number(d.slice(5, 7)) }, 'PurchaseOrders/DocumentLines': { LineNum: 0, UnitPrice: 777, LineTotal: 10 } })) as T[];
    }
    return months.map((d) => ({ DocEntry: companyId * 100 + Number(d.slice(5, 7)), DocNum: Number(d.slice(5, 7)), DocDate: d, CreationDate: d, CardName: `Proveedor ${companyId}`, Cancelled: 'tNO' })) as T[];
  },
};

const built = buildCatalogSource(config, new Set(familyColumnNames('purchase_orders').map((c) => c.toLowerCase())), { exec: async () => [], departmentsOf: async () => [], sap, now: () => TODAY });
const rawEntry: CatalogEntry = { id: 6, key: 'purchase_orders', label: 'Órdenes de compra', description: null, ownerArea: 'Compras', companyScope: 'viewer', companyId: null, allowedColumns: [], excludedColumns: [], rowFilter: 'catalog', maxRows: 200, active: true };
const baseCatalog = new Map([['purchase_orders', baseCatalogEntry(rawEntry, built)]]);

const group: Viewer = { userId: 'u-group', email: 'g@x.com', role: 'user', companyIds: [1, 2, 3] };
const onlyRyan: Viewer = { userId: 'u-ryan', email: 'r@x.com', role: 'user', companyIds: [2] };

function memoryStore() {
  const rows = new Map<string, StoredSlice & { sourceKey: string; companyId: number }>();
  const store: SliceStore = {
    async read(refs) {
      const out = new Map<string, StoredSlice>();
      for (const r of refs) {
        const hit = rows.get(r.key);
        if (hit) out.set(r.key, { set: hit.set, loadedAt: hit.loadedAt });
      }
      return out;
    },
    async write(ref, value) {
      rows.set(ref.key, { set: unpackFacts(packFacts(value.set)), loadedAt: value.loadedAt, sourceKey: ref.sourceKey, companyId: ref.company.id });
    },
  };
  return { rows, store };
}

const freeLease: LaneLease = { acquire: async () => true, renew: async () => ({ held: true, wanted: false }), release: async () => undefined };
let context: SliceContext | undefined;

function loaderOf(store: SliceStore, over: Partial<SliceLoaderDeps> = {}): SliceLoader {
  return createSliceLoader({
    store,
    lease: freeLease,
    async runInContext(c, run) {
      context = c;
      return run();
    },
    describe: (e) => (e instanceof SliceLoadError ? e : new SliceLoadError((e as Error).message === 'down' ? 'SAP no respondió a tiempo' : 'SAP no pudo entregar los datos', (e as Error).message === 'down' ? 'company' : 'none')),
    beforeRelease: async () => undefined,
    ...over,
  });
}

function pageOf(lines: string[]) {
  const p = parsePageDefinition(lines.join('\n'));
  if (!p.ok) throw new Error(p.reason);
  return p.root;
}

const PAGE = pageOf([
  'root = Stack([f, d, total, byCompany])',
  'f = Slicer("supplier", "Proveedor")',
  'd = DateRange("date", "Fecha", 6)',
  'total = SourceStat("purchase_orders", {measure: "documents"}, "Órdenes")',
  'byCompany = SourceChart("purchase_orders", {groupBy: "company", measure: "documents"}, "bar", "Por empresa")',
]);

function open(viewer: Viewer, slices: SliceLoader, over: Partial<InteractiveDeps> & { state?: Partial<DashboardState>; root?: typeof PAGE } = {}) {
  const events: DashboardEvent[] = [];
  const { state, root, ...deps } = over;
  const result = resolveInteractive(viewer, root ?? PAGE, { ...EMPTY_STATE, ...state }, {
    catalog: baseCatalog,
    allowedKeys: new Set(['purchase_orders']),
    runtime: { query: async () => [], sapGetAll: async () => [], sapEnabled: true },
    log: async () => undefined,
    pageId: 1,
    today: TODAY,
    slices,
    stamp: 's1',
    onEvent: (e) => events.push(e),
    ...deps,
  });
  result.catch(() => undefined);
  return { events, result };
}

/** One turn of the event loop: every ready promise callback runs before it ends. Never faked. */
const turn = () => new Promise<void>((r) => setImmediate(r));

/** Waits for a state, not for a time: a slow machine only takes more turns. */
async function until(ready: () => boolean): Promise<void> {
  while (!ready()) await turn();
}

/** A promise the test opens by hand. */
function gate() {
  let open!: () => void;
  const opened = new Promise<void>((r) => (open = r));
  return { opened, open };
}

/** Timers move only when the test says so; promises, setImmediate and Date stay real. */
const holdTimers = () => vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });

/** Only the facts: keys and times are long digits that may contain any number. */
const factsOf = (stored: StoredSlice[]) => JSON.stringify(stored.map((x) => x.set.facts));

const labelsOf = (block: { leaf?: unknown } | undefined) => ((block?.leaf as { labels?: string[] } | undefined)?.labels ?? []).slice().sort();
const headerReads = () => reads.filter((r) => r.path.startsWith('PurchaseOrders'));

beforeEach(() => {
  installCatalogSources('s1', new Map([['purchase_orders', built]]));
  behavior = async () => undefined;
  reads = [];
  active = 0;
  maxActive = 0;
  context = undefined;
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(() => {
  installCatalogSources(null, new Map());
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('access isolation of the stored results', () => {
  it('a person of one company never receives the stored facts of another company', async () => {
    const { store, rows } = memoryStore();
    await open(group, loaderOf(store)).result;
    expect(rows.size).toBe(3);
    reads = [];
    const { result, events } = open(onlyRyan, loaderOf(store));
    const r = await result;
    expect(labelsOf(r.blocks[1])).toEqual(['Ryan']);
    expect(r.slicers[0].values).toEqual(['Proveedor 2']);
    expect(JSON.stringify([r, events])).not.toMatch(/Farma|Kelab|Proveedor 1|Proveedor 3/);
    expect(reads).toHaveLength(0); // the slice of the shared company was reused
  });

  it('a revoked company disappears on the next request, without waiting for anything to expire', async () => {
    const { store } = memoryStore();
    const loader = loaderOf(store);
    expect(labelsOf((await open(group, loader).result).blocks[1])).toEqual(['Farma', 'Kelab', 'Ryan']);
    const later = await open({ ...group, companyIds: [1, 3] }, loader).result;
    expect(labelsOf(later.blocks[1])).toEqual(['Farma', 'Kelab']);
    const none = await open({ ...group, companyIds: [] }, loader).result;
    expect(labelsOf(none.blocks[1])).toEqual([]);
  });

  it('a revoked source shows a notice and never touches the store', async () => {
    const { store } = memoryStore();
    await open(group, loaderOf(store)).result;
    const read = vi.spyOn(store, 'read');
    const r = await open(group, loaderOf(store), { allowedKeys: new Set() }).result;
    expect(r.blocks[0].leaf).toMatchObject({ kind: 'notice', text: expect.stringContaining('No tiene permiso') });
    expect(read).not.toHaveBeenCalled();
  });

  it('sensitive fields: with and without the grant are different results', async () => {
    const { store, rows } = memoryStore();
    const rules: AccessRule[] = [{ sourceId: 6, companyId: null, departmentId: null, subprocessId: null, userRole: null, userId: 'u-group', canViewSensitive: true }];
    const facts = (v: Viewer) => ({ userId: v.userId, role: v.role, companyIds: v.companyIds, departmentIds: [], subprocesses: [] });
    const sources = new Map([['purchase_orders', built]]);
    await open(group, loaderOf(store), { catalog: entriesForViewer(baseCatalog, sources, rules, facts(group)) }).result;
    expect(factsOf([...rows.values()])).toContain('"unit_price":777');
    const before = new Set(rows.keys());
    await open(onlyRyan, loaderOf(store), { catalog: entriesForViewer(baseCatalog, sources, rules, facts(onlyRyan)) }).result;
    const own = [...rows].filter(([k]) => !before.has(k));
    expect(own).toHaveLength(1); // nothing stored for the other person was reused
    expect(factsOf(own.map(([, value]) => value))).not.toMatch(/777|unit_price/);
  });

  it('the key changes with company, backend, fields, window, detail and catalog', () => {
    const base = { sourceKey: 's', stamp: '1', company: COMPANIES[0], request: { window: { from: '2026-07-01', to: '2026-12-22' }, lines: false }, columns: ['a', 'b'] };
    const key = (over: object) => sliceRef({ ...base, ...over }, '2026-12-22').key;
    const keys = [
      key({}),
      key({ company: COMPANIES[1] }),
      key({ company: { ...COMPANIES[0], backend: 'a|other' } }),
      key({ columns: ['a', 'b', 'c'] }),
      key({ stamp: '2' }),
      key({ request: { ...base.request, lines: true } }),
      key({ request: { ...base.request, window: { from: '2026-08-01', to: '2026-12-22' } } }),
      key({ request: { ...base.request, window: { from: '2026-07-01', to: '2026-12-21' } } }),
    ];
    expect(new Set(keys).size).toBe(keys.length);
    expect(key({ columns: ['B', 'a', 'a'] })).toBe(keys[0]);
    // A window that ends today finds the result stored yesterday.
    expect(sliceRef({ ...base, request: { ...base.request, window: { from: '2026-07-01', to: '2026-12-23' } } }, '2026-12-23').key).toBe(keys[0]);
  });
});

describe('progressive loading', () => {
  it('sends the layout first, then each block with the companies that arrived', async () => {
    const { store } = memoryStore();
    const kelab = gate();
    behavior = (id) => (id === 3 ? kelab.opened : Promise.resolve());
    const { events, result } = open(group, loaderOf(store));
    await until(() => events.some((e) => e.type === 'block' && e.block.id === 1));
    expect(events[0]).toMatchObject({ type: 'layout', blocks: [{ id: 0, view: 'stat', title: 'Órdenes' }, { id: 1, view: 'chart' }] });
    const states = () => {
      const s = events.filter((e) => e.type === 'sources').at(-1);
      return s?.type === 'sources' ? s.sources[0].companies.map((c) => `${c.name}:${c.state}`).join() : '';
    };
    await until(() => states() === 'Farma:ready,Ryan:ready,Kelab:loading');
    kelab.open();
    const r = await result;
    expect(labelsOf(r.blocks[1])).toEqual(['Farma', 'Kelab', 'Ryan']);
    expect(r.blocks[0].leaf).toMatchObject({ value: '18' });
    expect(events.at(-1)?.type).toBe('done');
  }, 10_000);

  it('one failing company: the others are shown and the failure is named', async () => {
    const { store, rows } = memoryStore();
    behavior = async (id) => {
      if (id === 2) throw new Error('down');
    };
    const r = await open(group, loaderOf(store)).result;
    expect(labelsOf(r.blocks[1])).toEqual(['Farma', 'Kelab']);
    expect(r.sources[0].companies.find((c) => c.id === 2)).toMatchObject({ state: 'failed', message: 'SAP no respondió a tiempo' });
    expect(rows.size).toBe(2); // a failure is never stored
    expect(reads.filter((x) => x.companyId === 2)).toHaveLength(1); // and not asked again for the other blocks
  });

  it('every company fails: the block says why', async () => {
    behavior = async () => {
      throw new Error('down');
    };
    const r = await open(group, loaderOf(memoryStore().store)).result;
    expect(r.blocks[0].leaf).toMatchObject({ kind: 'notice', text: 'Ninguna empresa respondió: SAP no respondió a tiempo.' });
  });

  it('a company that takes too long is cut and the next ones continue', async () => {
    holdTimers();
    behavior = (id) => (id === 1 ? new Promise((_, reject) => context!.signal.addEventListener('abort', () => reject(new Error('cut')))) : Promise.resolve());
    const { result } = open(group, loaderOf(memoryStore().store, { limits: { sliceTimeoutMs: 40 } }));
    await until(() => reads.length === 1);
    await vi.advanceTimersByTimeAsync(39);
    expect(context!.signal.aborted).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    const r = await result;
    expect(labelsOf(r.blocks[1])).toEqual(['Kelab', 'Ryan']);
    expect(r.sources[0].companies[0]).toMatchObject({ state: 'failed', message: expect.stringContaining('se detuvo') });
  });

  it('the source has its own limit, queue included', async () => {
    holdTimers();
    const ryan = gate();
    behavior = (id) => (id === 2 ? ryan.opened : Promise.resolve());
    const { result } = open(group, loaderOf(memoryStore().store, { limits: { sourceTimeoutMs: 80 } }));
    await until(() => reads.some((x) => x.companyId === 2));
    await vi.advanceTimersByTimeAsync(80);
    const r = await result;
    expect(labelsOf(r.blocks[1])).toEqual(['Farma']);
    expect(r.sources[0].companies.map((c) => c.state)).toEqual(['ready', 'failed', 'failed']);
    ryan.open();
  });

  it('a comparison leaves out a company that is missing in one of the two periods', async () => {
    behavior = async (id, path) => {
      if (id === 2 && path.includes("ge '2026-07-01'")) throw new Error('broken');
    };
    const root = pageOf(['root = Stack([s])', 's = SourceStat("purchase_orders", {measure: "documents", compare: "previous_period"}, "Órdenes")']);
    const r = await open(group, loaderOf(memoryStore().store), { root }).result;
    // 2 companies x 6 months in both periods; without the rule the previous one would count 3 companies.
    expect(r.blocks[0].leaf).toMatchObject({ value: '12', trend: 'flat' });
  });
});

describe('stored results first, refresh behind', () => {
  it('shows the old result at once, refreshes it, and keeps it when the refresh fails', async () => {
    const { store, rows } = memoryStore();
    await open(group, loaderOf(store)).result;
    const old = Date.now() - 3 * 3_600_000;
    for (const row of rows.values()) row.loadedAt = old;
    reads = [];
    const refresh = gate();
    behavior = async (id) => {
      if (id === 3) throw new Error('down');
      await refresh.opened;
    };
    const { events, result } = open(group, loaderOf(store));
    await until(() => events.some((e) => e.type === 'block' && e.block.id === 1));
    const first = events.find((e) => e.type === 'block' && e.block.id === 1);
    expect(first?.type === 'block' && labelsOf(first.block)).toEqual(['Farma', 'Kelab', 'Ryan']);
    refresh.open();
    const r = await result;
    const [farma, , kelab] = r.sources[0].companies;
    expect(new Date(farma.loadedAt!).getTime()).toBeGreaterThan(old);
    expect(kelab).toMatchObject({ state: 'failed', loadedAt: new Date(old).toISOString() });
    expect(labelsOf(r.blocks[1])).toEqual(['Farma', 'Kelab', 'Ryan']);
  }, 10_000);

  it('a recent result is not asked again; "Actualizar" does ask', async () => {
    const { store, rows } = memoryStore();
    const loader = loaderOf(store);
    await open(group, loader).result;
    for (const row of rows.values()) row.loadedAt -= 2 * 60_000;
    reads = [];
    await open(group, loader).result;
    expect(reads).toHaveLength(0);
    await open(group, loader, { state: { fresh: true } }).result;
    expect(headerReads()).toHaveLength(3);
  });

  it('an export uses what is stored without refreshing it', async () => {
    const { store, rows } = memoryStore();
    await open(group, loaderOf(store)).result;
    for (const row of rows.values()) row.loadedAt -= 3_600_000;
    reads = [];
    const r = await open(group, loaderOf(store), { mode: 'export', onEvent: undefined }).result;
    expect(reads).toHaveLength(0);
    expect(r.blocks[1].export?.rows).toHaveLength(3);
  });
});

describe('load on SAP', () => {
  it('reads one company at a time and shares identical loads', async () => {
    behavior = turn; // long enough for another read to overlap, if it could
    const loader = loaderOf(memoryStore().store);
    const [a, b] = await Promise.all([open(group, loader).result, open({ ...group, userId: 'u-other' }, loader).result]);
    expect(labelsOf(a.blocks[1])).toEqual(labelsOf(b.blocks[1]));
    expect(headerReads()).toHaveLength(3);
    expect(maxActive).toBe(1);
  });

  it('a detail list and a short date range of the same source share one read', async () => {
    const root = pageOf([
      'root = Stack([d, total, list])',
      'd = DateRange("date", "Fecha", 1)',
      'total = SourceStat("purchase_orders", {measure: "documents"}, "Órdenes")',
      'list = SourceTable("purchase_orders", {view: "list", months: 12}, "Detalle")',
    ]);
    const r = await open(onlyRyan, loaderOf(memoryStore().store), { root }).result;
    expect(headerReads()).toHaveLength(1);
    expect(r.blocks[0].leaf).toMatchObject({ value: '1' }); // December only
    expect((r.blocks[1].leaf as { rows: unknown[] }).rows).toHaveLength(12);
  });

  it('when the person leaves, the queue empties and the read stops at the next page', async () => {
    holdTimers();
    const page = gate();
    const laneFree = gate();
    behavior = (id) => (id === 1 ? page.opened : Promise.resolve());
    const lease: LaneLease = { ...freeLease, release: async () => laneFree.open() };
    const leave = new AbortController();
    const { result } = open(group, loaderOf(memoryStore().store, { lease, limits: { abandonMs: 10 } }), { signal: leave.signal });
    await until(() => reads.length === 1);
    leave.abort();
    await expect(result).rejects.toThrow('aborted');
    // Nobody waits, but a filter change could still ask for it: the read goes on for a moment.
    await vi.advanceTimersByTimeAsync(9);
    expect(() => context!.checkpoint()).not.toThrow();
    await vi.advanceTimersByTimeAsync(1);
    expect(() => context!.checkpoint()).toThrow();
    page.open();
    // The lane is given up only when its queue is empty: any other read would have happened before.
    await laneFree.opened;
    expect(new Set(reads.map((r) => r.companyId))).toEqual(new Set([1]));
  });

  it('a filter change keeps the load that is running', async () => {
    holdTimers();
    const page = gate();
    behavior = (id) => (id === 1 ? page.opened : Promise.resolve());
    const loader = loaderOf(memoryStore().store, { limits: { abandonMs: 200 } });
    const request = vi.spyOn(loader, 'request');
    const leave = new AbortController();
    const first = open(group, loader, { signal: leave.signal });
    await until(() => reads.length === 1);
    leave.abort();
    await expect(first.result).rejects.toThrow('aborted');
    await vi.advanceTimersByTimeAsync(199);
    const next = open(group, loader, { state: { filters: [{ dimension: 'supplier', values: ['Proveedor 1'] }] } });
    await until(() => request.mock.calls.length === 6); // both pages asked for the 3 companies
    await vi.advanceTimersByTimeAsync(200); // the first page would have dropped them by now
    expect(() => context!.checkpoint()).not.toThrow();
    page.open();
    const r = await next.result;
    expect(r.blocks[0].leaf).toMatchObject({ value: '6' });
    expect(headerReads().filter((x) => x.companyId === 1)).toHaveLength(1);
  });

  it('two processes: the lease keeps them apart and the second one reuses what the first stored', async () => {
    const { store } = memoryStore();
    let owner: string | null = null;
    const leaseOf = (me: string): LaneLease => ({
      acquire: async () => (owner === null || owner === me ? ((owner = me), true) : false),
      renew: async () => ({ held: owner === me, wanted: false }),
      release: async () => void (owner = null),
    });
    behavior = turn; // long enough for another read to overlap, if it could
    const limits = { leasePollMs: 5 };
    await Promise.all([
      open(group, loaderOf(store, { lease: leaseOf('p1'), limits })).result,
      open(group, loaderOf(store, { lease: leaseOf('p2'), limits })).result,
    ]);
    expect(maxActive).toBe(1);
    expect(headerReads()).toHaveLength(3);
  });

  it('a lost lease stops the read instead of overlapping with the new owner', async () => {
    let held = true;
    behavior = () => new Promise((_, reject) => context!.signal.addEventListener('abort', () => reject(new Error('cut'))));
    const lease: LaneLease = { acquire: async () => true, renew: async () => ({ held, wanted: false }), release: async () => undefined };
    const { result } = open(onlyRyan, loaderOf(memoryStore().store, { lease, limits: { leaseRenewMs: 10 } }));
    await until(() => reads.length === 1);
    held = false;
    expect((await result).blocks[0].leaf).toMatchObject({ kind: 'notice' });
  });
});

describe('stored format', () => {
  it('keeps texts, numbers, empty values and flags', () => {
    const set = { facts: [{ a: 'x', n: 1.5, z: null }, { a: 'x', n: null, z: null }, { a: 'y', n: 0, z: null }], truncated: true, companyId: 3 };
    expect(unpackFacts(packFacts(set))).toEqual(set);
    expect(unpackFacts(packFacts({ facts: [], truncated: false, companyId: null }))).toEqual({ facts: [], truncated: false, companyId: null });
  });
});

describe('a detail list and the page filters', () => {
  const root = pageOf(['root = Stack([f, list])', 'f = Slicer("company", "Empresa")', 'list = SourceTable("purchase_orders", {view: "list", months: 12}, "Detalle")']);
  const rowsOf = (r: Awaited<ReturnType<typeof resolveInteractive>>) => (r.blocks[0].leaf as { rows: unknown[] }).rows.length;

  it('follows the filters on its own fields and says which ones it does not have', async () => {
    const loader = loaderOf(memoryStore().store);
    expect(rowsOf(await open(group, loader, { root }).result)).toBe(36);
    const r = await open(group, loader, { root, state: { filters: [{ dimension: 'company', values: ['Ryan'] }, { dimension: 'process', values: ['x'] }] } }).result;
    expect(rowsOf(r)).toBe(12);
    expect(r.blocks[0]).toMatchObject({ applied: ['company'], ignored: ['process'] });
  });
});

describe('a source loaded whole (not company by company)', () => {
  it('its lists never wait for facts that already arrived, whatever the moment they arrive', async () => {
    const whole = requestsConfig({ key: 'whole_source', overrideCode: false });
    const row = { request_id: 1, subject: 's', request_label: '1', id_company: 1, company: 'Farma', status: 'Abierta', process: 'p', created_at: '2026-12-01', is_open: 1 };
    const root = pageOf(['root = Stack([a, b, c])', 'a = SourceStat("whole_source", {view: "list"}, "Abiertas")', 'b = SourceTable("whole_source", {view: "list"}, "Detalle")', 'c = SourceStat("whole_source", {measure: "requests"}, "Total")']);
    for (let turns = 0; turns < 40; turns++) {
      const source = buildCatalogSource(whole, new Set(VIEW_COLUMNS), {
        exec: async () => {
          for (let i = 0; i < turns; i++) await Promise.resolve();
          return [row];
        },
        departmentsOf: async () => [],
        now: () => TODAY,
      });
      installCatalogSources('s1', new Map([['whole_source', source]]));
      const entry = baseCatalogEntry({ ...rawEntry, key: 'whole_source' }, source);
      const { result } = open(group, loaderOf(memoryStore().store), { root, catalog: new Map([['whole_source', entry]]), allowedKeys: new Set(['whole_source']) });
      const ended = await Promise.race([result.then((r) => r.blocks.length), new Promise((r) => setTimeout(() => r(`stuck after ${turns} turns`), 300))]);
      expect(ended).toBe(3);
    }
  });
});
