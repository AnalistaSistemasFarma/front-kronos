import { describe, expect, it } from 'vitest';
import type { TableColumn } from '../requests-general/tableField';
import type { LegalizationCatalog, ReadInvoice } from './invoiceReading';
import { formatTableCell } from '../requests-general/tableField';
import { isLegalizationTable, legalizationErrors, legalizationTotal, tableRowsFromInvoices } from './requestTable';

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
      column('k', 'Base', 'money'), column('l', 'Impuesto'), column('n', 'Código Impuesto'), column('o', 'Código Concepto'), column('m', 'Valor Impuesto', 'money'),
    ];
    const rows = tableRowsFromInvoices([{ ...invoice, lines: [{ ...line, description: 'Refrigerio' }, invoice.lines[1]] }], full, catalog);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toEqual({
      a: '2026-12-16', b: '900300400', c: 'TIENDA DEMO', d: 'RELACIONES PUBLICAS', e: 'Bogotá', f: 45977, g: 'Refrigerio',
      h: 'G4L5-58236', i: '5295', j: '8000', k: 38636, l: 'IVA 19%', n: 'IV19_SE', o: 'B1', m: 7341,
    });
    expect(rows[1]).not.toHaveProperty('l');
  });
  it('keeps in the remarks what the table has no column for', () => {
    const [row] = tableRowsFromInvoices([invoice], columns, catalog);
    expect(row.g).toBe('Factura G4L5-58236; concepto B1; cuenta 5295; centro de costo 8000; base 38636; impuesto IV19_SE; valor del impuesto 7341');
  });
  it('warns the approver about an invoice billed to somebody else', () => {
    const [row] = tableRowsFromInvoices([{ ...invoice, buyerNit: '901000111' }], columns, catalog);
    expect(row.g).toContain('REVISAR: facturada al NIT 901000111, no a EMPRESA DEMO');
  });
  it('tells accounting that the supplier must be created', () => {
    const [row] = tableRowsFromInvoices([{ ...invoice, supplierRegistered: false }], columns, catalog);
    expect(row.g).toContain('REVISAR: proveedor no registrado en SAP');
  });
  it('leaves empty a value that does not fit the type of the column', () => {
    const mixed = columns.map((c) => (c.key === 'e' ? { ...c, type: 'money' as const } : c.key === 'f' ? { ...c, type: 'text' as const } : c));
    const [row] = tableRowsFromInvoices([invoice], mixed, catalog);
    expect(row).not.toHaveProperty('e');
    expect(row.f).toBe('45977');
  });
});

describe('totals', () => {
  const full = [column('b', 'NIT'), column('d', 'Concepto'), column('k', 'Base', 'money'), column('m', 'Valor Impuesto', 'money'), column('f', 'Valor', 'money')];
  const field = (id: number, field_label: string, field_type: string) => ({ id, field_label, field_type, required: true, options: [], conditions: [], config_json: JSON.stringify({ columns: full }) });
  const fields = [field(1, 'Tabla Legalizaciones', 'table'), field(2, 'Valor a Pagar', 'money')];
  const rows = [{ b: '1', k: 50000, m: 4000, f: 54000 }, { b: '2', k: 100, f: 100 }];

  it('adds up the value column', () => {
    expect(legalizationTotal(full, rows)).toBe(54100);
    expect(legalizationTotal(full, [])).toBe(0);
  });
  it('accepts paying the total or less, never more', () => {
    expect(legalizationErrors(fields, { 1: rows, 2: 54100 })).toEqual({});
    expect(legalizationErrors(fields, { 1: rows, 2: 20000 })).toEqual({});
    expect(legalizationErrors(fields, { 1: rows, 2: 60000 })).toHaveProperty('field_2');
  });
  it('points at the rows whose base plus tax is not the value', () => {
    const errors = legalizationErrors(fields, { 1: [rows[0], { ...rows[1], f: 900 }], 2: 100 });
    expect(errors.field_1).toBe('La base más el impuesto no da el valor en la fila 2.');
  });
  it('shows money as pesos', () => {
    expect(formatTableCell(54000, 'money')).toBe('$ 54.000');
    expect(formatTableCell('860049609', 'text')).toBe('860049609');
    expect(formatTableCell('', 'money')).toBe('—');
  });
});
