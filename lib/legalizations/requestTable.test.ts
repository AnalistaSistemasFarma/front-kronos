import { describe, expect, it } from 'vitest';
import type { TableColumn } from '../requests-general/tableField';
import type { LegalizationCatalog, ReadInvoice } from './invoiceReading';
import { isLegalizationTable, tableRowsFromInvoices } from './requestTable';

const column = (key: string, label: string, type: TableColumn['type'] = 'text'): TableColumn => ({ key, label, type, required: false });
const columns = [
  column('a', 'Fecha', 'date'), column('b', 'NIT'), column('c', 'Nombre del Tercero'), column('d', 'Concepto'),
  column('e', 'Ciudad'), column('f', 'Valor', 'money'), column('g', 'Observación y/o Detalle de Transacción'),
];
const catalog: LegalizationCatalog = {
  companyName: 'EMPRESA DEMO', companyNit: '800100200', costCenters: [], habits: [],
  concepts: [{ code: 'B1', name: 'RELACIONES PUBLICAS', account: '5295' }],
  taxCodes: [{ code: 'IV19\u001f_SE', name: 'IVA 19%', rate: 19 }],
};
const line = { description: '', conceptCode: 'B1', taxCode: 'IV19\u001f_SE', costCenter: '8000', base: 38636.13, tax: 7340.87, confidence: 'high' as const, reason: '' };
const invoice: ReadInvoice = {
  fileName: 'a.pdf', readable: true, supplierNit: '900300400', supplierName: 'TIENDA DEMO', documentNumber: 'G4L5-58236',
  issueDate: '2026-12-16', buyerNit: '800100200', city: 'Bogotá', total: 46050, note: '', lines: [line, { ...line, taxCode: '', base: 73, tax: 0 }],
};

describe('legalization table of the request', () => {
  it('is recognized by its name and columns', () => {
    expect(isLegalizationTable('Tabla Legalizaciones', columns)).toBe(true);
    expect(isLegalizationTable('Tabla Pagos (Nomina)', columns)).toBe(false);
    expect(isLegalizationTable('Tabla Legalizaciones', columns.slice(0, 3))).toBe(false);
  });
  it('puts each value in its column', () => {
    const full = [
      ...columns, column('h', 'Número de Factura'), column('i', 'Cuenta'), column('j', 'Centro de Costo'),
      column('k', 'Base', 'money'), column('l', 'Impuesto'), column('m', 'Valor Impuesto', 'money'),
    ];
    const rows = tableRowsFromInvoices([{ ...invoice, lines: [{ ...line, description: 'Refrigerio' }, invoice.lines[1]] }], full, catalog);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toEqual({
      a: '2026-12-16', b: '900300400', c: 'TIENDA DEMO', d: 'B1 - RELACIONES PUBLICAS', e: 'Bogotá', f: 45977, g: 'Refrigerio',
      h: 'G4L5-58236', i: '5295', j: '8000', k: 38636, l: 'IV19_SE - IVA 19%', m: 7341,
    });
    expect(rows[1]).not.toHaveProperty('l');
  });
  it('keeps in the remarks what the table has no column for', () => {
    const [row] = tableRowsFromInvoices([invoice], columns, catalog);
    expect(row.g).toBe('Factura G4L5-58236; cuenta 5295; centro de costo 8000; base 38636; impuesto IV19_SE - IVA 19%; valor del impuesto 7341');
  });
  it('warns the approver about an invoice billed to somebody else', () => {
    const [row] = tableRowsFromInvoices([{ ...invoice, buyerNit: '901000111' }], columns, catalog);
    expect(row.g).toContain('REVISAR: facturada al NIT 901000111, no a EMPRESA DEMO');
  });
  it('leaves empty a value that does not fit the type of the column', () => {
    const mixed = columns.map((c) => (c.key === 'e' ? { ...c, type: 'money' as const } : c.key === 'f' ? { ...c, type: 'text' as const } : c));
    const [row] = tableRowsFromInvoices([invoice], mixed, catalog);
    expect(row).not.toHaveProperty('e');
    expect(row.f).toBe('45977');
  });
});
