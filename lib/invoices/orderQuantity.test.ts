import { describe, expect, it } from 'vitest';
import { availableQuantity, draftQuantityError, orderLinesOfDraft, pendingByLine, quantityError, type OrderDraftHeader } from './orderQuantity';

const header = (over: Partial<OrderDraftHeader> = {}): OrderDraftHeader => ({
  DocEntry: 1,
  CardCode: 'P1',
  NumAtCard: 'FE-1',
  U_SEND_State: 'LA',
  DocumentStatus: 'bost_Open',
  ...over,
});
const pending = (over: Partial<OrderDraftHeader>, synerlinkDrafts = [1], firmInvoices: { CardCode: string; NumAtCard: string }[] = []) =>
  pendingByLine({ lines: [{ draft: header(over), baseLine: 0, quantity: 4 }], synerlinkDrafts, firmInvoices }).get(0) ?? 0;

describe('quantity of an order held by invoices', () => {
  it('counts the open SynerLink drafts waiting for authorization or authorized', () => {
    expect(pending({})).toBe(4);
    expect(pending({ U_SEND_State: 'A' })).toBe(4);
    expect(pending({ U_SEND_State: 'NAD' })).toBe(0);
    expect(pending({ DocumentStatus: 'bost_Close' })).toBe(0);
  });

  it('does not count the drafts of SAPSEND nor the ones already posted', () => {
    expect(pending({}, [])).toBe(0);
    expect(pending({}, [1], [{ CardCode: 'p1', NumAtCard: 'fe-1' }])).toBe(0);
  });

  it('adds the drafts of the same line and never goes below zero', () => {
    const lines = [1, 2].map((DocEntry) => ({ draft: header({ DocEntry, NumAtCard: `FE-${DocEntry}` }), baseLine: 0, quantity: 0.1 + DocEntry }));
    expect(pendingByLine({ lines, synerlinkDrafts: [1, 2], firmInvoices: [] }).get(0)).toBe(3.2);
    expect(availableQuantity(2, 5)).toBe(0);
  });

  it('partial invoicing: up to the available quantity', () => {
    expect(quantityError(0, 10, 4, 6)).toBeNull();
    expect(quantityError(0, 10, 4, 6.5)).toContain('máximo 6');
  });
});

describe('sending an invoice again', () => {
  it('groups the lines of the draft by order and ignores the ones without order', () => {
    const byOrder = orderLinesOfDraft([
      { BaseType: 22, BaseEntry: 50, BaseLine: 0, Quantity: 2 },
      { BaseType: 22, BaseEntry: 50, BaseLine: 0, Quantity: 1 },
      { BaseType: 22, BaseEntry: 51, BaseLine: 3, Quantity: 5 },
      { BaseType: -1, BaseEntry: null, BaseLine: null, Quantity: 9 },
    ]);
    expect([...byOrder.keys()]).toEqual([50, 51]);
    expect(byOrder.get(50)?.get(0)).toBe(3);
  });

  it('refuses it when another invoice took the quantity in the meantime', () => {
    const orderDrafts = { lines: [{ draft: header({ DocEntry: 2 }), baseLine: 0, quantity: 8 }], synerlinkDrafts: [2], firmInvoices: [] };
    const order = [{ LineNum: 0, RemainingOpenQuantity: 10 }];
    expect(draftQuantityError(new Map([[0, 2]]), order, orderDrafts)).toBeNull();
    expect(draftQuantityError(new Map([[0, 3]]), order, orderDrafts)).toContain('línea 1');
    expect(draftQuantityError(new Map([[7, 1]]), order, orderDrafts)).toContain('línea 8');
  });
});
