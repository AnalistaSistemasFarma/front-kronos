import { describe, expect, it } from 'vitest';
import type { LegalizationCatalog, ReadInvoice } from './invoiceReading';
import { parseWarnings, readingWarnings, savedWarnings } from './readingWarnings';

const catalog: LegalizationCatalog = { companyName: 'DEMO', companyNit: '800100200', habits: [], costCenters: [{ code: '1', name: 'A' }], concepts: [{ code: 'C', name: 'C', account: '5' }], taxCodes: [{ code: 'T', name: 'T', rate: 10 }] };
const invoice = (changes: Partial<ReadInvoice> = {}): ReadInvoice => ({
  fileName: 'a.pdf', readable: true, supplierNit: '900300400', supplierName: 'CAFE', documentNumber: 'A1', issueDate: '2026-12-01', buyerNit: '800100200', city: '', total: 110, note: '',
  lines: [{ description: '', conceptCode: 'C', taxCode: 'T', costCenter: '1', base: 100, tax: 10, confidence: 'high', reason: '' }], ...changes,
});

describe('warnings of a reading', () => {
  it('has none for a clear invoice, even without the supplier in SAP', () => {
    expect(readingWarnings([invoice({ supplierRegistered: false })], catalog, {})).toEqual([]);
  });
  it('names the invoice and what to look at', () => {
    const [warning] = readingWarnings([invoice({ total: 500, lines: [{ ...invoice().lines[0], confidence: 'low' }] })], catalog, {});
    expect(warning).toMatch(/^CAFE A1: Las líneas no suman el total.*tiene dudas/);
  });
  it('fits in the history and comes back', () => {
    const many = Array.from({ length: 60 }, (_, i) => `${i} ${'x'.repeat(90)}`);
    const json = JSON.stringify(savedWarnings(many));
    expect(json.length).toBeLessThan(2000);
    expect(parseWarnings(json).at(-1)).toMatch(/^Y \d+ más\.$/);
    expect(parseWarnings('{"warn')).toEqual([]);
  });
});
