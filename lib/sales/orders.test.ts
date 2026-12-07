import { describe, expect, it } from 'vitest';
import { canCloseOrder, closeTrace, CLOSE_TRACE_MAX, createdByOf, orderLogistics, ORDERS_PAGE, ordersPath, toOrderLine, toOrderRow } from './orders';

/** SAP line field with the requested quantity (external contract). */
const SAP_REQUESTED_QTY = 'U_HBT_Cantidad';

describe('orders board · order view and close', () => {
  it('logistics block and lines with requested quantity', () => {
    expect(orderLogistics({ Address2: 'CRA 1', AddressExtension: { ShipToCity: 'Cali', ShipToCountry: 'CO', ShipToZipCode: '760001' }, PickRemark: 'Frágil' }))
      .toEqual({ destination: 'CRA 1', city: 'Cali', country: 'CO', zipCode: '760001', pickRemark: 'Frágil' });
    expect(orderLogistics({ Address: 'CLL 2' }).destination).toBe('CLL 2');
    expect(toOrderLine({ ItemCode: 'A', [SAP_REQUESTED_QTY]: 10, Quantity: 8, RemainingOpenQuantity: 8, Currency: 'COP', Price: 5, LineStatus: 'bost_Open' }))
      .toMatchObject({ itemCode: 'A', requested: 10, quantity: 8, open: 8, currency: 'COP', price: 5, status: 'Abierta' });
    expect(toOrderLine({ ItemCode: 'B' }).requested).toBeNull();
  });
  it('close reason as SAPSEND and only open orders can be closed', () => {
    expect(closeTrace('Ana', '  cliente   canceló ')).toBe('Ana: cliente canceló');
    expect(closeTrace('Ana', 'x'.repeat(400))).toHaveLength(CLOSE_TRACE_MAX);
    expect(canCloseOrder({ DocumentStatus: 'bost_Open', Cancelled: 'tNO' })).toBe(true);
    expect(canCloseOrder({ DocumentStatus: 'bost_Close', Cancelled: 'tNO' })).toBe(false);
    expect(canCloseOrder({ DocumentStatus: 'bost_Open', Cancelled: 'tYES' })).toBe(false);
  });
});

describe('panel de pedidos · ruta', () => {
  it('busca por cliente, NIT, OC y número; fechas, estado y origen', () => {
    const p = ordersPath({ q: '2761', desde: '2026-11-01', hasta: '2026-11-30', estado: 'abiertos', origen: 'synerlink', page: 1 });
    expect(p).toContain("(contains(CardCode,'2761') or contains(CardName,'2761') or contains(NumAtCard,'2761') or DocNum eq 2761)");
    expect(p).toContain("DocDate ge '2026-11-01' and DocDate le '2026-11-30' and DocumentStatus eq 'bost_Open' and startswith(U_SEND_SolCom,'V')");
    expect(p).toContain(`$top=${ORDERS_PAGE}&$skip=${ORDERS_PAGE}`);
  });
  it('escapa el texto y no pone DocNum si no es número; ignora fechas mal escritas', () => {
    const p = ordersPath({ q: "o'neil", desde: '01/11/2026' });
    expect(p).toContain("contains(CardName,'o''neil')");
    expect(p).not.toContain('DocNum eq');
    expect(p).not.toContain('DocDate ge');
  });
  it('sin filtros lista todo ordenado del más reciente', () => {
    expect(ordersPath({})).not.toContain('$filter');
    expect(ordersPath({})).toContain('$orderby=DocEntry desc');
  });
});

describe('panel de pedidos · filas', () => {
  it('estado, origen SynerLink y datos', () => {
    const r = toOrderRow({ DocEntry: 2761, DocNum: 2761, DocDate: '2026-11-03T00:00:00Z', CardCode: 'C', DocumentStatus: 'bost_Open', Cancelled: 'tNO', U_SEND_SolCom: 'V866', DocTotal: 4648 });
    expect(r).toMatchObject({ docNum: 2761, docDate: '2026-11-03', status: 'Abierto', draftDocEntry: 866, total: 4648 });
    expect(toOrderRow({ DocEntry: 1, Cancelled: 'tYES', DocumentStatus: 'bost_Close' }).status).toBe('Cancelado');
    expect(toOrderRow({ DocEntry: 1, U_SEND_SolCom: null }).draftDocEntry).toBeNull();
  });
});

describe('orders board · SAPSEND fields', () => {
  it('reads the internal comment and who created the order', () => {
    const r = toOrderRow({ DocEntry: 1, U_SEND_InterComments: 'Lote 123', U_SEND_TraCreatedBy: '2026-11-05 10:20 | Oferta Creada por Ana Pérez' });
    expect(r.interComments).toBe('Lote 123');
    expect(r.createdBy).toBe('Ana Pérez');
    expect(ordersPath({})).toContain('U_SEND_InterComments,U_SEND_TraCreatedBy');
  });
  it('keeps traces it does not understand and handles SynerLink traces', () => {
    expect(createdByOf('03/12/26 7:00 | Oferta creada por Luis en SynerLink')).toBe('Luis');
    expect(createdByOf('2026-11-05 | Orden Directa creada por Eva ✅')).toBe('Eva');
    expect(createdByOf('Importado')).toBe('Importado');
    expect(createdByOf(null)).toBe('');
  });
});
