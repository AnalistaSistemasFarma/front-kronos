import { describe, expect, it } from 'vitest';
import {
  attachmentFileName,
  attachmentFilePath,
  attachmentsPath,
  chunk,
  externalSalesOrdersPath,
  toExternalSalesRow,
  companyKeyword,
  extractOcNumbers,
  mapStatus,
  numAtCardMatches,
  PAGE_SIZE,
  purchaseOrderAttachmentEntryPath,
  purchaseOrderDetailPath,
  purchaseOrdersPath,
  salesOrderByDocNumPath,
  salesOrdersByOcPath,
  salesOrdersDetailPath,
  toMatchRow,
} from './queries';

describe('cruce OV/OC · palabra clave de CardName', () => {
  it('usa la palabra clave del grupo o el nombre tal cual', () => {
    expect(companyKeyword('LABORATORIOS RYAN')).toBe('RYAN');
    expect(companyKeyword('Meditrack S.A.S')).toBe('MEDITRACK');
    expect(companyKeyword('Farmalógica')).toBe('FARMALOGICA');
    expect(companyKeyword('Empresa Nueva')).toBe('Empresa Nueva');
  });
});

describe('cruce OV/OC · OC del proveedor', () => {
  it('varios clientes, ID de OC, estado y fechas; página 2', () => {
    const p = purchaseOrdersPath({
      clientKeywords: ['MEDITRACK', 'RYAN'],
      purchaseOrderId: '11766',
      status: 'Abierto',
      dateFrom: '2026-10-01',
      dateTo: '2026-10-31',
      skip: 50,
    });
    expect(p.startsWith('PurchaseOrders?$select=DocEntry,DocNum,')).toBe(true);
    expect(p).toContain(
      "$filter=(contains(CardName,'MEDITRACK') or contains(CardName,'RYAN')) and DocNum eq 11766 and DocumentStatus eq 'bost_Open' and DocDate ge '2026-10-01' and DocDate le '2026-10-31'"
    );
    expect(p).toContain(`$orderby=DocEntry desc&$top=${PAGE_SIZE}&$skip=${PAGE_SIZE}&$inlinecount=allpages`);
  });

  it('búsqueda inversa: restringe a los DocNum encontrados; ignora ID y fechas inválidas', () => {
    const p = purchaseOrdersPath({ clientKeywords: ["O'NEIL"], purchaseOrderId: 'abc', docNums: [1, 2], dateFrom: '01/10/2026', skip: 0 });
    expect(p).toContain("contains(CardName,'O''NEIL')");
    expect(p).toContain('(DocNum eq 1 or DocNum eq 2)');
    expect(p).not.toContain('DocNum eq abc');
    expect(p).not.toContain('DocDate ge');
    expect(p).toContain('$skip=0');
  });

  it('estado Cerrado excluye canceladas; Cancelado usa Cancelled', () => {
    expect(purchaseOrdersPath({ clientKeywords: ['K'], status: 'Cerrado', skip: 0 })).toContain(
      "DocumentStatus eq 'bost_Close' and Cancelled eq 'tNO'"
    );
    expect(purchaseOrdersPath({ clientKeywords: ['K'], status: 'Cancelado', skip: 0 })).toContain("Cancelled eq 'tYES'");
  });
});

describe('cruce OV/OC · OV del cliente', () => {
  it('busca las OC en NumAtCard y limita al proveedor', () => {
    const p = salesOrdersByOcPath([11766, 11767], 'RYAN');
    expect(p).toContain(
      "$filter=(contains(NumAtCard,'11766') or contains(NumAtCard,'11767')) and contains(CardName,'RYAN')"
    );
    expect(p).toContain('$orderby=DocumentStatus desc,DocNum desc');
  });

  it('búsqueda inversa por número de OV', () => {
    expect(salesOrderByDocNumPath(57, 'RYAN')).toContain("$filter=DocNum eq 57 and contains(CardName,'RYAN')");
  });

  it('detalle del modal: OC y OV con DocumentLines', () => {
    const po = purchaseOrderDetailPath(11766, 'MEDITRACK');
    expect(po).toContain(',Address,U_SEND_TraOrdCre,DocumentLines');
    expect(po).toContain("$filter=DocNum eq 11766 and contains(CardName,'MEDITRACK')");
    expect(purchaseOrderDetailPath(11766, null)).toContain('$filter=DocNum eq 11766&');
    const so = salesOrdersDetailPath([57, 58], 'RYAN');
    expect(so).toContain(',Address,ShipToCode,CreationDate,DocumentLines');
    expect(so).toContain("$filter=(DocNum eq 57 or DocNum eq 58) and contains(CardName,'RYAN')");
  });

  it('anexos de la OC: listado y archivo', () => {
    expect(purchaseOrderAttachmentEntryPath(11766)).toBe('PurchaseOrders(11766)?$select=AttachmentEntry');
    expect(attachmentsPath(51462)).toBe('Attachments2(51462)');
    expect(attachmentFileName({ FileName: '2g5cztuer_3881', FileExtension: 'pdf' })).toBe('2g5cztuer_3881.pdf');
    expect(attachmentFileName({ FileName: 'a.PDF', FileExtension: 'pdf' })).toBe('a.PDF');
    expect(attachmentFilePath(51462, "O'K.pdf")).toBe("Attachments2(51462)/$value?filename='O''K.pdf'");
  });

  it('parte los DocNum en tandas', () => {
    expect(chunk([1, 2, 3, 4, 5], 2)).toEqual([[1, 2], [3, 4], [5]]);
  });

  it('NumAtCard coincide con el número exacto', () => {
    expect(numAtCardMatches('OC 11766', 11766)).toBe(true);
    expect(numAtCardMatches('11766', 11766)).toBe(true);
    expect(numAtCardMatches('OC 117660', 11766)).toBe(false);
    expect(numAtCardMatches('OC 211766', 11766)).toBe(false);
    expect(numAtCardMatches(null, 11766)).toBe(false);
  });

  it('extrae los números de OC del NumAtCard', () => {
    expect(extractOcNumbers('OC 11766')).toEqual([11766]);
    expect(extractOcNumbers('OC 1 / OC 2 / OC 1')).toEqual([1, 2]);
    expect(extractOcNumbers(null)).toEqual([]);
  });
});

describe('cruce OV/OC · filas', () => {
  it('mapea el estado', () => {
    expect(mapStatus('bost_Open', 'tNO')).toBe('Abierto');
    expect(mapStatus('bost_Close', 'tNO')).toBe('Cerrado');
    expect(mapStatus('bost_Close', 'tYES')).toBe('Cancelado');
  });

  it('arma la fila con la primera OV y cuenta las demás', () => {
    const po = {
      DocEntry: 11766,
      DocNum: 11766,
      DocDate: '2026-10-06T00:00:00Z',
      CardName: 'MEDITRACK S.A.S',
      DocTotal: 930580,
      DocCurrency: '$',
      Comments: 'SOL:3881/DOC:ANEX/RAFAEL PEDROZO',
      DocumentStatus: 'bost_Close',
      Cancelled: 'tNO',
    };
    const so = { DocNum: 57, DocDate: '2026-10-21T00:00:00Z', DocumentStatus: 'bost_Close', NumAtCard: 'OC 11766' };
    const row = toMatchRow(po, 'LABORATORIOS RYAN', 'MEDITRACK', [so, { ...so, DocNum: 58 }]);
    expect(row).toMatchObject({
      purchase_order_id: '11766',
      purchase_order_status: 'Cerrado',
      purchase_order_created_at: '2026-10-06',
      sales_order_id: '57',
      sales_order_status: 'Cerrado',
      sales_order_created_at: '2026-10-21',
      sales_orders_count: 2,
      total: 930580,
      currency: '$',
      purchase_comments: 'SOL:3881/DOC:ANEX/RAFAEL PEDROZO',
    });
  });

  it('OC sin OV', () => {
    const row = toMatchRow({ DocEntry: 1, DocNum: 1, DocumentStatus: 'bost_Open' }, 'A', 'B', []);
    expect(row.sales_order_id).toBeNull();
    expect(row.sales_orders_count).toBe(0);
  });
});

describe('cruce OV/OC · cliente externo (ASISFARMA, FRESENIUS)', () => {
  it('OV del proveedor hacia el cliente externo, con filtros y cursor', () => {
    const p = externalSalesOrdersPath({
      customerKeyword: 'ASISFARMA',
      salesOrderId: '57',
      purchaseOrderRef: '900',
      status: 'Abierto',
      dateFrom: '2026-10-01',
      skip: 50,
      top: 50,
    });
    expect(p.startsWith('Orders?$select=DocEntry,DocNum,')).toBe(true);
    expect(p).toContain(
      "$filter=contains(CardName,'ASISFARMA') and DocNum eq 57 and contains(NumAtCard,'900') and DocumentStatus eq 'bost_Open' and DocDate ge '2026-10-01'"
    );
    expect(p).toContain('$orderby=DocEntry desc&$top=50&$skip=50&$inlinecount=allpages');
  });

  it('fila solo con la OV: la OC va vacía', () => {
    const so = { DocEntry: 9, DocNum: 57, DocDate: '2026-10-21T00:00:00Z', DocumentStatus: 'bost_Open', DocTotal: 100, DocCurrency: 'COP' };
    const row = toExternalSalesRow(so, { id: 3, name: 'LABORATORIOS RYAN' }, { id: -1, name: 'ASISFARMA' });
    expect(row).toMatchObject({
      client_company: 'LABORATORIOS RYAN',
      supplier_company: 'ASISFARMA',
      supplier_company_id: -1,
      client_company_id: 3,
      purchase_order_id: null,
      purchase_order_status: null,
      sales_order_id: '57',
      sales_order_status: 'Abierto',
      external_customer: true,
      total: 100,
    });
  });
});
