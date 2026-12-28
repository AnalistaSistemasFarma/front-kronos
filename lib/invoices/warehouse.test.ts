import { describe, expect, it } from 'vitest';
import { invoiceWarehouse, withWarehouse } from './warehouse';

describe('warehouse of an invoice without order', () => {
  it('uses MPR01 for Ryan and none for the other companies', () => {
    expect(invoiceWarehouse(2, null)).toBe('MPR01');
    for (const companyId of [1, 3, 6, 7, 8, 9]) expect(invoiceWarehouse(companyId, null)).toBeNull();
  });

  it('the configured warehouse wins', () => {
    expect(invoiceWarehouse(2, ' B2 ')).toBe('B2');
    expect(invoiceWarehouse(2, '  ')).toBe('MPR01');
    expect(invoiceWarehouse(3, 'B1')).toBe('B1');
  });

  it('adds the warehouse to every line, or leaves the lines alone', () => {
    const lines = [{ ItemCode: 'A' }, { ItemCode: 'B' }];
    expect(withWarehouse(lines, 'MPR01')).toEqual([
      { ItemCode: 'A', WarehouseCode: 'MPR01' },
      { ItemCode: 'B', WarehouseCode: 'MPR01' },
    ]);
    expect(withWarehouse(lines, null)).toEqual(lines);
  });
});
