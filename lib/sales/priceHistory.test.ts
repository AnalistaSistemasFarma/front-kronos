import { describe, expect, it } from 'vitest';
import type { CustomerOrderLine } from './customerOrders';
import { priceChangePct, priceHistoryByItem } from './priceHistory';

const l = (type: CustomerOrderLine['type'], docEntry: number, docDate: string, itemCode: string, unitPrice: number): CustomerOrderLine => ({
  type, docEntry, docNum: docEntry, docDate, numAtCard: '', itemCode, itemName: itemCode, quantity: 1, unitPrice,
});

describe('customer price history per item', () => {
  const lines = [
    l('Invoices', 10, '2026-11-20', 'A', 1500),
    l('Orders', 20, '2026-11-25', 'A', 1450),
    l('Invoices', 9, '2026-08-01', 'A', 1400),
    l('Invoices', 8, '2026-07-01', 'A', 0),
    l('Quotations', 5, '2026-11-30', 'A', 999),
    l('Orders', 30, '2026-12-01', 'A', 1300),
    l('Invoices', 11, '2026-10-10', 'B', 80),
  ];
  it('last invoiced price first, newest first, without gifts, quotations or this offer documents', () => {
    const h = priceHistoryByItem(lines, ['A', 'B', 'C'], { exclude: [{ type: 'Orders', docEntry: 30 }] });
    expect(h.A.lastPrice).toBe(1500);
    expect(h.A.lastDate).toBe('2026-11-20');
    expect(h.A.lastType).toBe('Invoices');
    expect(h.A.lines.map((x) => x.docEntry)).toEqual([20, 10, 9]);
    expect([h.A.minPrice, h.A.maxPrice, h.A.count]).toEqual([1400, 1500, 3]);
    expect(h.B.lastPrice).toBe(80);
    expect(h.C).toEqual({ lines: [], lastPrice: null, lastDate: null, lastType: null, minPrice: null, maxPrice: null, count: 0 });
  });
  it('falls back to the last order when there is no invoice, and caps the lines', () => {
    const h = priceHistoryByItem([l('Orders', 1, '2026-01-01', 'X', 10), l('Orders', 2, '2026-02-01', 'X', 12)], ['X'], { perItem: 1 });
    expect(h.X.lastPrice).toBe(12);
    expect(h.X.lines).toHaveLength(1);
    expect(h.X.count).toBe(2);
  });
  it('percent change against the previous price', () => {
    expect(priceChangePct(1350, 1500)).toBe(-10);
    expect(priceChangePct(1500, null)).toBeNull();
    expect(priceChangePct(10, 0)).toBeNull();
  });
});
