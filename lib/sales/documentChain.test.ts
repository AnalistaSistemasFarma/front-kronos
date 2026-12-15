import { describe, expect, it } from 'vitest';
import { chainTargetsPath, collectDocs, normalizeStatus, readDocumentChain } from './documentChain';

type Row = Record<string, unknown>;
const head = (e: number, status = 'O', extra: Row = {}) => ({ DocEntry: e, DocNum: e + 1000, DocDate: '2026-12-14', DocTotal: e * 10, DocCurrency: 'COP', DocumentStatus: status, Cancelled: 'N', ...extra });
const line = (baseType: number, baseEntry: number) => ({ BaseType: baseType, BaseEntry: baseEntry });
const rows = (entity: string, docs: [Row, Row[]][]) => docs.flatMap(([h, ls]) => ls.map((l) => ({ [entity]: h, [`${entity}/DocumentLines`]: l })));

/** Fake Service Layer: answers each $crossjoin by entity, base type and base entries in the filter. */
function fakeSap(order: Row, data: Record<string, { baseType: number; baseEntry: number; rows: Row[] }[]>) {
  const calls: string[] = [];
  const getOne = async (path: string) => {
    calls.push(path);
    return order;
  };
  const getAll = async (path: string) => {
    calls.push(path);
    const entity = /^\$crossjoin\((\w+),/.exec(path)![1];
    const baseType = Number(/\/DocumentLines\/BaseType eq (\d+)/.exec(path)![1]);
    const entries = [...path.matchAll(/\/DocumentLines\/BaseEntry eq (\d+)/g)].map((m) => Number(m[1]));
    return (data[entity] ?? []).filter((x) => x.baseType === baseType && entries.includes(x.baseEntry)).flatMap((x) => x.rows);
  };
  return { calls, getOne, getAll };
}

describe('chainTargetsPath', () => {
  it('orders by key and filters by base type and entries', () => {
    const p = chainTargetsPath('Invoices', 15, [5189, 5189, 0, -1])!;
    expect(p).toContain('$crossjoin(Invoices,Invoices/DocumentLines)');
    expect(p).toContain('Invoices/DocumentLines/BaseType eq 15');
    expect(p).toContain('(Invoices/DocumentLines/BaseEntry eq 5189)');
    expect(p).toContain('$orderby=Invoices/DocEntry,Invoices/DocumentLines/LineNum');
  });
  it('returns null without bases', () => {
    expect(chainTargetsPath('DeliveryNotes', 17, [])).toBeNull();
  });
});

describe('normalizeStatus', () => {
  it('reads entity and $crossjoin codes', () => {
    expect(normalizeStatus('bost_Open', 'tNO')).toBe('open');
    expect(normalizeStatus('C', 'N')).toBe('closed');
    expect(normalizeStatus('C', 'Y')).toBe('cancelled');
    expect(normalizeStatus('bost_Close', 'tYES')).toBe('cancelled');
  });
});

describe('collectDocs', () => {
  it('keeps one document per DocEntry with all its bases', () => {
    const r = rows('Invoices', [[head(10), [line(15, 1), line(15, 2), line(15, 1)]]]);
    const docs = collectDocs('invoice', 'Invoices', r);
    expect(docs).toHaveLength(1);
    expect(docs[0]).toMatchObject({ docEntry: 10, docNum: 1010, status: 'open', baseEntries: [1, 2], baseKind: 'delivery' });
  });
});

describe('readDocumentChain', () => {
  it('order with two deliveries and one invoice', async () => {
    const sap = fakeSap({ DocEntry: 4151, DocNum: 4151, DocDate: '2026-12-14T00:00:00Z', DocTotal: 1514720, DocumentStatus: 'bost_Close', Cancelled: 'tNO' }, {
      DeliveryNotes: [{ baseType: 17, baseEntry: 4151, rows: rows('DeliveryNotes', [[head(5189, 'C'), [line(17, 4151), line(17, 4151)]], [head(5190, 'C'), [line(17, 4151)]]]) }],
      Invoices: [
        { baseType: 15, baseEntry: 5189, rows: rows('Invoices', [[head(4948), [line(15, 5189)]]]) },
        { baseType: 15, baseEntry: 5190, rows: rows('Invoices', [[head(4948), [line(15, 5190)]]]) },
      ],
    });
    const chain = await readDocumentChain(4151, sap.getAll, sap.getOne);
    expect(chain.order).toMatchObject({ kind: 'order', docNum: 4151, docDate: '2026-12-14', status: 'closed' });
    expect(chain.deliveries.map((d) => d.docEntry)).toEqual([5189, 5190]);
    expect(chain.invoices).toHaveLength(1);
    expect(chain.invoices[0]).toMatchObject({ docEntry: 4948, baseEntries: [5189, 5190], baseKind: 'delivery', status: 'open' });
    expect(chain.creditNotes).toEqual([]);
  });

  it('order invoiced directly, without deliveries', async () => {
    const sap = fakeSap(head(300, 'bost_Close', { Cancelled: 'tNO' }), {
      Invoices: [{ baseType: 17, baseEntry: 300, rows: rows('Invoices', [[head(77), [line(17, 300)]]]) }],
      CreditNotes: [{ baseType: 13, baseEntry: 77, rows: rows('CreditNotes', [[head(9, 'C'), [line(13, 77)]]]) }],
    });
    const chain = await readDocumentChain(300, sap.getAll, sap.getOne);
    expect(chain.deliveries).toEqual([]);
    expect(chain.invoices[0]).toMatchObject({ docEntry: 77, baseKind: 'order', baseEntries: [300] });
    expect(chain.creditNotes[0]).toMatchObject({ kind: 'creditNote', docEntry: 9, baseKind: 'invoice', status: 'closed' });
  });

  it('order without documents', async () => {
    const sap = fakeSap(head(500, 'bost_Open', { Cancelled: 'tNO' }), {});
    const chain = await readDocumentChain(500, sap.getAll, sap.getOne);
    expect(chain.order?.status).toBe('open');
    expect(chain.deliveries).toEqual([]);
    expect(chain.invoices).toEqual([]);
    expect(chain.creditNotes).toEqual([]);
    // No credit-note query without invoices; the calls run one after another.
    expect(sap.calls.some((c) => c.startsWith('$crossjoin(CreditNotes'))).toBe(false);
  });
});
