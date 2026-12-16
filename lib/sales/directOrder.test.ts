import { beforeEach, describe, expect, it, vi } from 'vitest';
import { isDirectOrderDraft, NO_SALE_ACCESS_MESSAGE, OFFER_COLUMNS, ORDER_COLUMNS, relationColumns, saleTitle } from './directOrder';

const h = vi.hoisted(() => ({ queries: [] as string[], ownerRows: [] as unknown[], salesAccess: [] as { idCompany: number; canRead: boolean }[] }));

vi.mock('../../dbconfig.js', () => ({ default: {} }));
vi.mock('mssql', () => {
  const request = () => {
    const r = {
      input: () => r,
      query: async (q: string) => {
        h.queries.push(q);
        return { recordset: h.ownerRows };
      },
    };
    return r;
  };
  return { default: { connect: async () => ({ request }), Int: 'Int', NVarChar: () => 'NVarChar' } };
});
vi.mock('../prisma', () => ({ prisma: { user: { findUnique: async () => ({ id: 'owner-1' }) } } }));
vi.mock('./access', () => ({ getSalesAccess: async () => h.salesAccess }));

const { canReadLinkedSale, PROCESS_OWNER_CLAUSE } = await import('./requestAccess');

/** Request 8091 (KELAB, direct order process): order draft 1649 with no quotation -> order 260. */
const kelabDraft = { DocObjectCode: 'oOrders', DocumentLines: [{ ItemCode: 'A1', BaseType: -1, BaseEntry: null }] };
/** OLP offer: the order draft comes from quotation 900. */
const offerDraft = { DocObjectCode: 'oOrders', DocumentLines: [{ ItemCode: 'A1', BaseType: 23, BaseEntry: 900 }] };

describe('isDirectOrderDraft', () => {
  it('is true for an order draft without a base quotation', () => {
    expect(isDirectOrderDraft(kelabDraft)).toBe(true);
    expect(isDirectOrderDraft({ DocObjectCode: '17', DocumentLines: [] })).toBe(true);
  });
  it('is false when the draft comes from a quotation or is not an order draft', () => {
    expect(isDirectOrderDraft(offerDraft)).toBe(false);
    expect(isDirectOrderDraft({ DocObjectCode: 'oQuotations', DocumentLines: [] })).toBe(false);
    expect(isDirectOrderDraft({})).toBe(false);
  });
});

describe('relationColumns', () => {
  it('starts the map at the order for a direct order', () => {
    expect(relationColumns(true, [{ kind: 'draft' }, { kind: 'order' }])).toEqual(ORDER_COLUMNS);
    expect(ORDER_COLUMNS[0]).toBe('order');
  });
  it('keeps the draft while the direct order is not in SAP yet', () => {
    expect(relationColumns(true, [{ kind: 'draft' }])).toEqual(['draft', 'order', 'delivery', 'invoice']);
  });
  it('keeps the full offer map otherwise', () => {
    expect(relationColumns(false, [{ kind: 'order' }])).toEqual(OFFER_COLUMNS);
  });
});

describe('saleTitle', () => {
  it('shows the order number for a direct order', () => {
    expect(saleTitle(true, '260', 260)).toBe('Pedido de venta en SAP · pedido #260');
    expect(saleTitle(true, '1649', null)).toBe('Pedido de venta en SAP · borrador #1649');
  });
  it('keeps the offer title for offers', () => {
    expect(saleTitle(false, '1164', 4151)).toBe('Oferta de venta en SAP · borrador #1164');
  });
  it('the access message is not about an offer', () => {
    expect(NO_SALE_ACCESS_MESSAGE).not.toMatch(/oferta/i);
  });
});

describe('canReadLinkedSale', () => {
  beforeEach(() => {
    h.queries = [];
    h.ownerRows = [];
    h.salesAccess = [];
  });
  it('checks the owner of the request process (direct orders have no human task)', async () => {
    h.ownerRows = [{ ok: 1 }];
    expect(await canReadLinkedSale('owner@example.com', 8091, 9)).toBe(true);
    expect(h.queries[0]).toContain(PROCESS_OWNER_CLAUSE);
    expect(PROCESS_OWNER_CLAUSE).toContain('user_process_category_request_general');
    expect(PROCESS_OWNER_CLAUSE).toContain('pcrg.id_request_general = rg.id');
  });
  it('denies a user with no link and no sales permission in the company', async () => {
    h.salesAccess = [{ idCompany: 3, canRead: true }];
    expect(await canReadLinkedSale('other@example.com', 8091, 9)).toBe(false);
  });
  it('allows a sales reader of the company', async () => {
    h.salesAccess = [{ idCompany: 9, canRead: true }];
    expect(await canReadLinkedSale('reader@example.com', 8091, 9)).toBe(true);
  });
});
