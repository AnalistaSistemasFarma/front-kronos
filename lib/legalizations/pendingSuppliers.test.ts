import { describe, expect, it } from 'vitest';
import { parseSavedSuppliers, savedSuppliers, stillMissingText, suppliersOf } from './pendingSuppliers';

describe('pending suppliers', () => {
  it('lists each supplier once, with a name when some row has it', () => {
    expect(suppliersOf([{ nit: '1', name: '' }, { nit: '1', name: ' CAFE DEMO ' }, { nit: '', name: 'X' }, { nit: '2', name: 'B' }])).toEqual([{ nit: '1', name: 'CAFE DEMO' }, { nit: '2', name: 'B' }]);
  });
  it('fits in the history and comes back the same', () => {
    const many = Array.from({ length: 40 }, (_, i) => ({ nit: `90030040${i}`, name: 'N'.repeat(80) }));
    const json = JSON.stringify(savedSuppliers(many));
    expect(json.length).toBeLessThan(2000);
    expect(parseSavedSuppliers(json)).toEqual(many.slice(0, 15));
    expect(parseSavedSuppliers('{"missing":[{"n')).toEqual([]);
    expect(parseSavedSuppliers(null)).toEqual([]);
  });
  it('says who is missing', () => {
    expect(stillMissingText([{ nit: '1', name: 'CAFE' }])).toBe('Todavía falta un proveedor en SAP: CAFE (NIT 1). Créalo en SAP y vuelve a resolver la tarea.');
    expect(stillMissingText([{ nit: '1', name: 'CAFE' }, { nit: '2', name: '' }])).toContain('faltan 2 proveedores en SAP: CAFE (NIT 1), NIT 2. Créalos');
  });
});
