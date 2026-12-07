import { describe, expect, it } from 'vitest';
import { LOG_ROW_FIELDS, logsFilter, logsPath, offerCredit, offerTrace, toLogLine, toLogRow } from './offerLogs';
import { ordersPath, toOrderRow } from './orders';
import { pickExisting } from './sendFields';

/** SAP user field names (external contract). */
const F = {
  state: 'U_SEND_State', created: 'U_SEND_TraCreatedBy', user: 'U_SEND_UserName', b: 'U_SEND_TraStateB', bTime: 'U_SEND_TraStateBTime',
  ap: 'U_SEND_TraStateAP', apTime: 'U_SEND_TraStateAPTime', apOk: 'U_SEND_TraAproAP', ae: 'U_SEND_TraStateAE', aeDeny: 'U_SEND_TraDenAE',
  orderCreated: 'U_SEND_TraOrdCre', cancelled: 'U_SEND_TraOrdCan', reason: 'U_SEND_CanOfe', requested: 'U_HBT_Cantidad', listPrice: 'U_SEND_PriceLP',
};

describe('offers log board · path', () => {
  it('open offers by default, search, dates and state; never UserSign', () => {
    expect(logsFilter({})).toBe("DocObjectCode eq 'oOrders' and DocumentStatus eq 'bost_Open'");
    const f = logsFilter({ q: '123', from: '2026-11-01', to: '2026-11-30', status: 'AE' });
    expect(f).toContain('or DocNum eq 123');
    expect(f).toContain("DocDate ge '2026-11-01' and DocDate le '2026-11-30'");
    expect(f).toContain("U_SEND_State eq 'AE'");
    expect(f).not.toContain('UserSign');
    expect(logsFilter({ status: 'todas' })).toBe("DocObjectCode eq 'oOrders'");
    expect(logsFilter({ status: 'cerradas' })).toContain("DocumentStatus eq 'bost_Close'");
  });
  it('selects only the existing SAPSEND fields', () => {
    const existing = new Set([F.state, F.user, F.b]);
    const fields = pickExisting(LOG_ROW_FIELDS, existing);
    expect(fields).toEqual([F.state, F.user, F.b]);
    const p = logsPath({ page: 1 }, fields);
    expect(p).not.toContain(F.created);
    expect(p).toContain('$top=50&$skip=50');
  });
});

describe('offers log board · rows and view', () => {
  it('stages, state label, who created it and how it ended', () => {
    const r = toLogRow({
      DocEntry: 9, DocNum: 9, DocumentStatus: 'bost_Close', [F.state]: 'NADC', [F.user]: 'Ana', [F.b]: 'SI', [F.ap]: 'SI', [F.ae]: 'NO',
      [F.cancelled]: '2026-11-03 | Oferta de Venta cancelada', [F.reason]: 'CV',
    });
    expect(r.open).toBe(false);
    expect(r.stateLabel).toBe('No aprobó dirección comercial');
    expect(r.createdBy).toBe('Ana');
    expect(r.steps).toEqual({ draft: true, quantities: false, prices: true, commercial: false, administrative: false });
    expect(r.cancelReason).toBe('Cartera vencida');
  });
  it('trace in order, without empty or false entries', () => {
    const t = offerTrace({
      [F.created]: '2026-11-01 | Oferta creada por Ana', [F.b]: 'SI', [F.bTime]: '2026-11-01 08:00', [F.ap]: 'SI', [F.apTime]: '2026-11-01 09:00',
      [F.apOk]: '2026-11-01 10:00 | Luis aprobó precios', [F.aeDeny]: 'false', [F.orderCreated]: '2026-11-02 | Orden de Venta creada',
    });
    expect(t).toEqual([
      '2026-11-01 | Oferta creada por Ana',
      '2026-11-01 08:00 | La oferta cambió a estado "En borrador"',
      '2026-11-01 09:00 | La oferta cambió a estado "En autorización de precios"',
      '2026-11-01 10:00 | Luis aprobó precios',
      '2026-11-02 | Orden de Venta creada',
    ]);
    expect(offerTrace({ [F.user]: 'Eva' })).toEqual(['Creada por Eva']);
  });
  it('lines (backorder, in order) and credit block', () => {
    expect(toLogLine({ ItemCode: 'A', UnitPrice: 10, [F.listPrice]: 12, [F.requested]: 5, Quantity: 5, RemainingOpenInventoryQuantity: 0 }))
      .toMatchObject({ price: 10, listPrice: 12, requested: 5, approved: 5, backorder: 0, inOrder: true });
    const c = offerCredit({ CreditLimit: 100, CurrentAccountBalance: 80, OpenDeliveryNotesBalance: 0, OpenOrdersBalance: 20 }, 30, 20);
    expect(c).toEqual({ limit: 100, limitWithTolerance: 120, pctTolerance: 20, balance: 80, overPct: 30 });
    expect(offerCredit({ CreditLimit: 0 }, 10, 20).overPct).toBeNull();
  });
});

describe('orders board · missing SAPSEND fields', () => {
  it('selects only the given fields and falls back to the user name', () => {
    const p = ordersPath({ origen: 'synerlink' }, [F.user, F.state]);
    expect(p).not.toContain(F.created);
    expect(p).not.toContain('U_SEND_SolCom');
    expect(toOrderRow({ DocEntry: 1, [F.user]: 'Ana' }).createdBy).toBe('Ana');
  });
});
