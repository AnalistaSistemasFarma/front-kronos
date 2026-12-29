import { describe, expect, it } from 'vitest';
import { longestDigitGroup, normalizeInvoiceNumber, pickDuplicate, type DraftCandidate, type InvoiceCandidate } from './duplicates';

const draft = (over: Partial<DraftCandidate> = {}): DraftCandidate => ({
  DocEntry: 10,
  CardCode: 'P1',
  NumAtCard: 'FE-100',
  U_SEND_State: 'LA',
  DocumentStatus: 'bost_Open',
  ...over,
});
const invoice = (over: Partial<InvoiceCandidate> = {}): InvoiceCandidate => ({
  DocEntry: 20,
  DocNum: 900,
  CardCode: 'P1',
  NumAtCard: 'FE-100',
  CancelStatus: 'csNo',
  DocumentStatus: 'bost_Close',
  ...over,
});

describe('duplicate supplier invoice', () => {
  it('ignores case and extra spaces in the number', () => {
    expect(normalizeInvoiceNumber('  fe   100 ')).toBe('FE 100');
    expect(pickDuplicate([draft({ NumAtCard: ' fe-100 ' })], [], 'p1', 'FE-100')).toMatchObject({ kind: 'draft', number: 10 });
  });

  it('finds an open draft or a posted invoice of the same supplier', () => {
    expect(pickDuplicate([], [invoice()], 'P1', 'FE-100')).toMatchObject({ kind: 'invoice', number: 900 });
    expect(pickDuplicate([draft({ CardCode: 'P2' })], [invoice({ CardCode: 'P2' })], 'P1', 'FE-100')).toBeNull();
    expect(pickDuplicate([draft({ NumAtCard: 'FE-1001' })], [], 'P1', 'FE-100')).toBeNull();
  });

  it('a not authorized or closed draft and a cancelled invoice free the number', () => {
    const drafts = [draft({ U_SEND_State: 'NAD' }), draft({ DocumentStatus: 'bost_Close' })];
    expect(pickDuplicate(drafts, [invoice({ CancelStatus: 'csYes' })], 'P1', 'FE-100')).toBeNull();
  });

  it('narrows the search with the longest group of digits', () => {
    expect(longestDigitGroup('FE12-2026-004')).toBe('2026');
    expect(longestDigitGroup('ABC')).toBeNull();
  });
});
