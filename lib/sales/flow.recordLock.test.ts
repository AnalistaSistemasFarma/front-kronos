import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * Regression 2026-12-14: 20 sales offers for the same customer were authorized in a burst and the
 * "create sales order" SAP task ran in parallel. SAP created every order but answered -311
 * ("Record locked by another transaction [ORDR.CardCode]") on the draft write of 9 of them, so the
 * tasks stayed in error. The Service Layer is simulated: a write that arrives while another write
 * for the same customer is in flight fails with -311, as SAP does.
 */

const h = vi.hoisted(() => ({
  inFlight: 0,
  locks: 0,
  orders: [] as { DocEntry: number; marker: string }[],
  drafts: new Map<number, Record<string, unknown>>(),
  nextOrder: 4146,
  externalLocks: 0,
  postLockAfterCreate: 0,
  patchExternalLocks: 0,
  closeLocks: 0,
  steps: [] as { name: string; status: string }[],
}));

vi.mock('../../dbconfig.js', () => ({ default: {} }));
vi.mock('mssql', () => {
  const request = () => {
    let req = 0;
    const r = {
      input: (name: string, _t: unknown, v: unknown) => {
        if (name === 'req') req = Number(v);
        return r;
      },
      query: async (q: string) =>
        /FROM dbo\.sales_authorization/.test(q)
          ? { recordset: [{ id: req, id_company: 3, doc_entry: req - 7928 + 1163, status: 'pending', order_doc_entry: null }] }
          : { recordset: [], rowsAffected: [1] },
    };
    return r;
  };
  const sql = { connect: async () => ({ request }), Int: 'Int', NVarChar: () => 'NVarChar', Bit: 'Bit', MAX: -1 };
  return { default: sql };
});
vi.mock('../purchases/authorization', () => ({ companySap: vi.fn(async () => ({ baseUrl: 'x', sessionId: 's' })) }));
vi.mock('../purchases/drafts', () => ({ todayBogota: () => '2026-12-14' }));
vi.mock('./trm', () => ({ trmBlock: async () => null }));
vi.mock('../workflow-sap/executionLog', () => ({
  withStep: async (s: { stepName: string }, fn: () => Promise<unknown>) => {
    try {
      const r = await fn();
      h.steps.push({ name: s.stepName, status: 'ok' });
      return r;
    } catch (e) {
      h.steps.push({ name: s.stepName, status: 'error' });
      throw e;
    }
  },
}));
// Same helpers, without the real 2 s / 5 s / 10 s waits.
vi.mock('../sap/draftWrite', async () => {
  const actual = await vi.importActual<typeof import('../sap/draftWrite')>('../sap/draftWrite');
  return {
    ...actual,
    retryOnRecordLocked: <T>(fn: (attempt: number) => Promise<T>, opts: Parameters<typeof actual.retryOnRecordLocked>[1] = {}) =>
      actual.retryOnRecordLocked(fn, { ...opts, sleepFn: async () => undefined }),
  };
});
vi.mock('../sap/serviceLayer', async () => {
  const actual = await vi.importActual<typeof import('../sap/serviceLayer')>('../sap/serviceLayer');
  const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
  const lockError = () =>
    new actual.SapError(
      'SAP write failed (400)',
      400,
      '{"error":{"code":-311,"message":{"value":"Record locked by another transaction  [ORDR.CardCode]  [Message 131-311]"}}}'
    );
  // Every write locks the customer record for a while.
  const write = async <T>(fn: () => T): Promise<T> => {
    if (h.inFlight > 0) {
      h.locks++;
      throw lockError();
    }
    h.inFlight++;
    await sleep(5);
    try {
      return fn();
    } finally {
      h.inFlight--;
    }
  };
  return {
    ...actual,
    sapLogout: async () => undefined,
    sapGetAll: async () => [],
    sapGet: async (_s: unknown, path: string) => {
      if (path.startsWith('Orders?')) {
        const marker = /U_SEND_SolCom eq '([^']+)'/.exec(path)?.[1];
        const o = h.orders.find((x) => x.marker === marker);
        return { value: o ? [{ DocEntry: o.DocEntry, DocNum: o.DocEntry }] : [] };
      }
      if (path.startsWith('BusinessPartners(')) return { CardCode: '900149596', ShipToDefault: 'MAIN', BPAddresses: [] };
      const entry = Number(/Drafts\((\d+)\)/.exec(path)?.[1]);
      if (!h.drafts.has(entry)) {
        h.drafts.set(entry, {
          DocEntry: entry,
          CardCode: '900149596',
          U_SEND_State: 'AP',
          DocumentLines: [{ ItemCode: 'A1', Quantity: 1, Price: 10 }],
        });
      }
      return { ...h.drafts.get(entry) };
    },
    sapPatch: async (_s: unknown, path: string, body: Record<string, unknown>) => {
      if (h.patchExternalLocks > 0) {
        h.patchExternalLocks--;
        h.locks++;
        throw lockError();
      }
      return write(() => {
        const entry = Number(/Drafts\((\d+)\)/.exec(path)?.[1]);
        Object.assign(h.drafts.get(entry) ?? {}, body);
      });
    },
    // Document actions (Drafts(n)/Close) answer 204 with an empty body: they go through sapPostText.
    sapPostText: async (_s: unknown, path: string) => {
      if (h.closeLocks > 0) {
        h.closeLocks--;
        h.locks++;
        throw lockError();
      }
      return write(() => {
        const entry = Number(/Drafts\((\d+)\)/.exec(path)?.[1]);
        Object.assign(h.drafts.get(entry) ?? {}, { DocumentStatus: 'bost_Close' });
        return '';
      });
    },
    sapPost: async (_s: unknown, path: string, body?: Record<string, unknown>) => {
      if (path !== 'Orders') throw new Error(`unexpected sapPost ${path}`);
      if (h.externalLocks > 0) {
        h.externalLocks--;
        h.locks++;
        throw lockError();
      }
      return write(() => {
        const o = { DocEntry: h.nextOrder++, marker: String(body?.U_SEND_SolCom) };
        h.orders.push(o);
        if (h.postLockAfterCreate > 0) {
          // SAP committed the order but the response came back as a lock error.
          h.postLockAfterCreate--;
          h.locks++;
          throw lockError();
        }
        return { DocEntry: o.DocEntry, DocNum: o.DocEntry };
      });
    },
  };
});

import { createOrder } from './flow';

beforeEach(() => {
  h.inFlight = 0;
  h.locks = 0;
  h.orders = [];
  h.drafts = new Map();
  h.nextOrder = 4146;
  h.externalLocks = 0;
  h.postLockAfterCreate = 0;
  h.patchExternalLocks = 0;
  h.closeLocks = 0;
  h.steps = [];
});

describe('Sales · create order with SAP record locks (-311)', () => {
  it('20 orders of the same customer launched at once: all created, one per draft, no lock', async () => {
    const requests = Array.from({ length: 20 }, (_, i) => 7928 + i);
    const results = await Promise.all(requests.map((r) => createOrder(r, 'server')));
    expect(results.every((r) => r.ok)).toBe(true);
    expect(h.locks).toBe(0);
    expect(h.orders).toHaveLength(20);
    expect(new Set(h.orders.map((o) => o.marker)).size).toBe(20);
    expect([...h.drafts.values()].every((d) => d.U_SEND_State === 'A' && d.DocumentStatus === 'bost_Close')).toBe(true);
  });

  it('a lock from another session on the order POST is retried and the order is created once', async () => {
    h.externalLocks = 2;
    const r = await createOrder(7928, 'server');
    expect(r.ok).toBe(true);
    expect(h.locks).toBe(2);
    expect(h.orders).toHaveLength(1);
  });

  it('when SAP created the order but answered -311, the retry finds it and does not duplicate it', async () => {
    h.postLockAfterCreate = 1;
    const r = await createOrder(7928, 'server');
    expect(r).toEqual({ ok: true, detail: 'Pedido 4146 creado en SAP' });
    expect(h.orders).toHaveLength(1);
    expect(h.drafts.get(1163)?.U_SEND_State).toBe('A');
  });

  it('a lock on the draft write after the order is retried (the 2026-12-14 failure)', async () => {
    h.patchExternalLocks = 2;
    const r = await createOrder(7928, 'server');
    expect(r.ok).toBe(true);
    expect(h.orders).toHaveLength(1);
    expect(h.drafts.get(1163)?.U_SEND_State).toBe('A');
  });

  it('a retry of a task whose order already exists only finishes the draft (no new order)', async () => {
    h.orders.push({ DocEntry: 4152, marker: 'V1163' });
    const r = await createOrder(7928, 'retry');
    expect(r).toEqual({ ok: true, detail: 'Pedido 4152 creado en SAP' });
    expect(h.orders).toHaveLength(1);
    expect(h.drafts.get(1163)?.U_SEND_State).toBe('A');
  });

  it('a lock on the draft Close is retried in the same queue and the draft ends closed', async () => {
    h.closeLocks = 2;
    const r = await createOrder(7928, 'server');
    expect(r.ok).toBe(true);
    expect(h.drafts.get(1163)?.DocumentStatus).toBe('bost_Close');
    expect(h.steps.find((s) => s.name === 'Cerrar borrador de venta')?.status).toBe('ok');
  });

  it('a Close that keeps failing is recorded as an error step, not ignored; the order stays created', async () => {
    h.closeLocks = 10;
    const r = await createOrder(7928, 'server');
    expect(r.ok).toBe(true);
    expect(h.orders).toHaveLength(1);
    expect(h.steps.find((s) => s.name === 'Cerrar borrador de venta')?.status).toBe('error');
  });

  it('an already closed draft is not closed again', async () => {
    h.orders.push({ DocEntry: 4151, marker: 'V1164' });
    h.drafts.set(1164, { DocEntry: 1164, CardCode: '900149596', U_SEND_State: 'A', DocumentStatus: 'bost_Close', DocumentLines: [] });
    const r = await createOrder(7929, 'retry');
    expect(r.ok).toBe(true);
    expect(h.steps.some((s) => s.name === 'Cerrar borrador de venta')).toBe(false);
  });

  it('after the 3 retries the lock is reported as an error', async () => {
    h.externalLocks = 10;
    const r = await createOrder(7928, 'server');
    expect(r.ok).toBe(false);
    expect(h.orders).toHaveLength(0);
    if (!r.ok) expect(r.error).toMatch(/Record locked/);
  });
});
