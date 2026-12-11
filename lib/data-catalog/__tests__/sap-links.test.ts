import { describe, expect, it } from 'vitest';
import { baseHeadersPath, baseRanges, businessDaysBetween, documentLinks, indexBaseHeaders, needsLinks } from '../sap-links';
import { familyColumnNames, SAP_FAMILIES, sapDocumentRows } from '../sap-documents';

describe('document links (base documents, lead time, traceability)', () => {
  it('business days: Colombian holidays and weekends are skipped, same day = 0', () => {
    expect(businessDaysBetween('2026-12-04', '2026-12-04')).toBe(0);
    // Fri 2026-12-04 -> Mon 2026-12-07: one business day
    expect(businessDaysBetween('2026-12-04', '2026-12-07')).toBe(1);
    // Mon 2026-12-07 -> Wed 2026-12-09: 8 Dec (Inmaculada Concepción) is a holiday
    expect(businessDaysBetween('2026-12-07', '2026-12-09')).toBe(1);
    expect(businessDaysBetween('2026-12-09', '2026-12-01')).toBeNull();
  });

  it('base ranges and paths only accept known object types and integers', () => {
    const r = baseRanges([{ type: 1470000113, entry: 50 }, { type: 1470000113, entry: 12 }, { type: 999, entry: 1 }, { type: 22, entry: 0 }]);
    expect([...r.keys()]).toEqual([1470000113]);
    expect(r.get(1470000113)).toMatchObject({ min: 12, max: 50 });
    expect(baseHeadersPath(1470000113, { min: 12, max: 50 })).toBe('PurchaseRequests?$select=DocEntry,DocNum,DocDate,CreationDate&$filter=DocEntry ge 12 and DocEntry le 50&$orderby=DocEntry');
    expect(() => baseHeadersPath(999, { min: 1, max: 2 })).toThrow();
  });

  it('a document: earliest base, traceability flag, cancelled without values', () => {
    const bases = new Map(indexBaseHeaders(1470000113, [{ DocEntry: 1, DocNum: 101, CreationDate: '2026-12-01' }, { DocEntry: 2, DocNum: 102, CreationDate: '2026-12-03' }]));
    const lines = [{ BaseType: 1470000113, BaseEntry: 2 }, { BaseType: 1470000113, BaseEntry: 1 }, { BaseType: -1, BaseEntry: null }];
    expect(documentLinks({ key: 'k', cancelled: false, createdDay: '2026-12-07', lines }, bases)).toEqual({
      BaseDocType: 'Solicitud de compra',
      BaseDocLabel: 'SC 102',
      BaseLinkedPct: 100,
      LinkedDocKey: 'k',
      LeadTimeDays: 4,
    });
    expect(documentLinks({ key: 'k', cancelled: false, createdDay: '2026-12-07', lines: [{ BaseType: -1 }] }, bases)).toMatchObject({ BaseDocType: 'Sin documento base', BaseLinkedPct: 0, LinkedDocKey: null, LeadTimeDays: null });
    expect(documentLinks({ key: 'k', cancelled: true, createdDay: '2026-12-07', lines }, bases)).toMatchObject({ BaseLinkedPct: null, LeadTimeDays: null });
  });

  it('rows: link values once per document; every document family exposes the link columns', () => {
    const po = SAP_FAMILIES.get('purchase_orders')!;
    expect(familyColumnNames('purchase_orders')).toEqual(expect.arrayContaining(['BaseDocType', 'BaseLinkedPct', 'LeadTimeDays', 'LinkedDocKey']));
    expect(needsLinks(['CompanyName', 'LeadTimeDays'])).toBe(true);
    expect(needsLinks(['CompanyName'])).toBe(false);
    const bases = new Map(indexBaseHeaders(1470000113, [{ DocEntry: 1, DocNum: 101, CreationDate: '2026-12-01' }]));
    const doc = { DocEntry: 9, DocNum: 9, DocDate: '2026-12-07', CreationDate: '2026-12-07', DocTotal: 100, VatSum: 0, Cancelled: 'tNO', DocumentLines: [{ LineNum: 0, ItemCode: 'A', LineTotal: 60, BaseType: 1470000113, BaseEntry: 1 }, { LineNum: 1, ItemCode: 'B', LineTotal: 40, BaseType: 1470000113, BaseEntry: 1 }] };
    const lines = sapDocumentRows([doc], po.entities[0], { id: 1, name: 'F' }, { salesPeople: new Map(), bases }, true, { includeCancelled: true });
    expect(lines.map((r) => r.LeadTimeDays)).toEqual([4, null]);
    expect(lines.map((r) => r.BaseLinkedPct)).toEqual([100, null]);
    const header = sapDocumentRows([doc], po.entities[0], { id: 1, name: 'F' }, { salesPeople: new Map(), bases }, false, { includeCancelled: true });
    expect(header[0]).toMatchObject({ LeadTimeDays: 4, BaseLinkedPct: 100, BaseDocLabel: 'SC 101' });
  });
});
