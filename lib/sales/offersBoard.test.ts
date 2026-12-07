import { describe, expect, it } from 'vitest';
import { backorderLineCount, OFFER_SEND_FIELDS, offersEntity, offersFilter, offersPath, toOfferRow } from './offersBoard';

/** SAP user field names (external contract). */
const F = { state: 'U_SEND_State', inter: 'U_SEND_InterComments', backorder: 'U_SEND_backO' };

describe('offers board · views', () => {
  it('offers in process by default: open drafts not approved, never UserSign', () => {
    const f = offersFilter({});
    expect(f).toBe("DocObjectCode eq 'oOrders' and DocumentStatus eq 'bost_Open' and U_SEND_State ne 'A'");
    expect(f).not.toContain('UserSign');
    expect(offersFilter({ view: 'AE' })).toContain("U_SEND_State eq 'AE'");
  });
  it('quotation views: pending quantities and backorder are open quotations; all has no status filter', () => {
    expect(offersEntity('pendientes')).toBe('Quotations');
    expect(offersFilter({ view: 'pendientes' })).toBe("DocumentStatus eq 'bost_Open'");
    expect(offersFilter({ view: 'todas' })).toBe('');
    expect(offersPath({ view: 'todas' }, [])).not.toContain('$filter');
    expect(offersPath({ view: 'backorder' }, [])).toContain('DocumentLines');
    expect(offersPath({ view: 'pendientes' }, [])).not.toContain('DocumentLines');
  });
  it('search, dates, existing fields and paging', () => {
    const p = offersPath({ q: '77', from: '2026-11-01', to: '2026-11-30', page: 2 }, [F.state]);
    expect(p).toContain('or DocNum eq 77');
    expect(p).toContain("DocDate ge '2026-11-01' and DocDate le '2026-11-30'");
    expect(p).toContain(`DocumentStatus,${F.state}&`);
    expect(p).not.toContain(F.inter);
    expect(p).toContain('$top=50&$skip=100');
    expect(OFFER_SEND_FIELDS).toContain(F.inter);
  });
});

describe('offers board · rows', () => {
  it('state, comments, creation date and backorder lines', () => {
    const r = toOfferRow({
      DocEntry: 5, DocNum: 105, CreationDate: '2026-11-02T00:00:00Z', DocDate: '2026-11-01', DocumentStatus: 'bost_Open', [F.state]: 'AP', [F.inter]: 'Lote 1',
      DocumentLines: [{ [F.backorder]: 'B' }, { [F.backorder]: null }, { [F.backorder]: 'SB' }],
    }, 'Quotations');
    expect(r).toMatchObject({ entity: 'Quotations', docNum: 105, createdOn: '2026-11-02', open: true, state: 'AP', stateLabel: 'En autorización de precios', interComments: 'Lote 1', backorderLines: 2 });
    expect(backorderLineCount(undefined)).toBe(0);
  });
});
