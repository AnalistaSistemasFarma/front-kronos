import { describe, expect, it } from 'vitest';
import { checkValueMapRow, valueMapResolver, type ValueMapRow } from '../value-maps';
import { SAP_FAMILIES, sapDocumentRows } from '../sap-documents';

const rows: ValueMapRow[] = [
  { id: 1, mapKey: 'cost_factor', companyId: null, kind: 'account_prefix', sourceValue: '14', targetValue: 'Inventario' },
  { id: 2, mapKey: 'cost_factor', companyId: null, kind: 'account_prefix', sourceValue: '1405', targetValue: 'Materia prima' },
  { id: 3, mapKey: 'cost_factor', companyId: 2, kind: 'account_prefix', sourceValue: '1405', targetValue: 'MP Ryan' },
  { id: 4, mapKey: 'cost_factor', companyId: 1, kind: 'item_group', sourceValue: 'Caja Plegadizas', targetValue: 'Material de empaque' },
  { id: 5, mapKey: 'cost_factor', companyId: null, kind: 'item_group', sourceValue: 'SERVICIOS', targetValue: 'Servicios' },
];

describe('cost factor map', () => {
  const f = valueMapResolver(rows, 'Sin clasificar');
  it('longest account prefix first, the company before all companies, then the item group', () => {
    expect(f(1, 'SERVICIOS', '14050505')).toBe('Materia prima');
    expect(f(2, 'SERVICIOS', '14050501')).toBe('MP Ryan');
    expect(f(1, 'SERVICIOS', '14650505')).toBe('Inventario');
    expect(f(1, 'CAJA PLEGADIZAS', '26059505')).toBe('Material de empaque');
    expect(f(2, 'CAJA PLEGADIZAS', null)).toBe('Sin clasificar');
    expect(f(3, 'servicios', '73958506')).toBe('Servicios');
    expect(f(3, null, null)).toBe('Sin clasificar');
  });
  it('rows are validated', () => {
    expect(checkValueMapRow({ mapKey: 'cost_factor', companyId: null, kind: 'account_prefix', sourceValue: '7345', targetValue: 'Mantenimiento' })).toBeNull();
    expect(checkValueMapRow({ mapKey: 'nope', companyId: null, kind: 'account_prefix', sourceValue: '7345', targetValue: 'X' })).toMatch(/mapa/);
    expect(checkValueMapRow({ mapKey: 'cost_factor', companyId: null, kind: 'account_prefix', sourceValue: '73 45', targetValue: 'X' })).toMatch(/prefijo/);
    expect(checkValueMapRow({ mapKey: 'cost_factor', companyId: 0, kind: 'item_group', sourceValue: 'A', targetValue: 'X' })).toMatch(/empresa/);
  });
  it('rows of a family carry ItemFactor and AccountCode', () => {
    const po = SAP_FAMILIES.get('purchase_orders')!;
    const doc = { DocEntry: 1, DocNum: 1, DocDate: '2026-11-03', DocTotal: 100, VatSum: 0, Cancelled: 'tNO', DocumentLines: [{ LineNum: 0, ItemCode: 'SERV0000', LineTotal: 100, AccountCode: '14050505' }] };
    const out = sapDocumentRows([doc], po.entities[0], { id: 1, name: 'F' }, { salesPeople: new Map(), itemGroups: new Map([['SERV0000', 'SERVICIOS']]), factor: f }, true, { includeCancelled: true });
    expect(out[0]).toMatchObject({ ItemFactor: 'Materia prima', AccountCode: '14050505', ItemGroup: 'SERVICIOS' });
  });
});
