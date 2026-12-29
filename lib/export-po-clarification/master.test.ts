import { describe, expect, it } from 'vitest';
import { customerKey, fillForCustomer, fillForItem, parseMasterSheet, sameCustomer } from './master';

// 2026-12-28: the DATOS sheet of the export workbook proposes the data of each customer and item.

const HEADER = ['CLIENTE', 'PRODUCTO', 'ARTICULO', 'PRESENTACION COMERCIAL', 'TERMINO NEGOCIACION', 'PAIS', 'TITULAR REGISTRO',
  'CANTIDAD POR CORRUGADO', 'MARCACION ETIQUETA', null, 'TERMINAL DESTINO', 'Selectividad', null, null, 'Estado DEX', 'CLIENTE'];
const row = (customer: string, item: string, extra: Partial<Record<number, unknown>> = {}) => {
  const r: unknown[] = [customer, `Producto ${item}`, item, 'CAJA X 10', 'CIP', 'NICARAGUA  ', 'FL-NICARAGUA', 1000, '', null, 'PUERTO CORINTO. ', 'Verde', null, null, 'OK', 'OTRO'];
  for (const [i, v] of Object.entries(extra)) r[Number(i)] = v;
  return r;
};

describe('DATOS sheet', () => {
  it('reads the rows by header name and reports the problems without stopping', () => {
    const { rows, problems } = parseMasterSheet([
      HEADER,
      row('REFANIC', 'PTAM0157'),
      row('REFANIC', 'ptcp0157', { 4: 'N.A.' }),
      row('REFANIC', 'PTAM0157'),
      row('', 'PTIM0157'),
      [],
    ]);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ customerName: 'REFANIC', itemCode: 'PTAM0157', country: 'NICARAGUA', unitsPerBox: 1000 });
    expect(rows[0]).not.toHaveProperty('destination'); // column K is a loose list, not the customer's port
    expect(rows[1]).toMatchObject({ itemCode: 'PTCP0157', incoterm: '' });
    expect(problems).toHaveLength(2);
    expect(problems[0]).toContain('repetido');
    expect(problems[1]).toContain('falta el cliente');
  });

  it('rejects a sheet without the customer or item columns', () => {
    expect(parseMasterSheet([['PRODUCTO', 'PAIS']]).problems[0]).toContain('CLIENTE');
    expect(parseMasterSheet([]).rows).toEqual([]);
  });

  it('reads formula and rich text cells', () => {
    const { rows } = parseMasterSheet([HEADER, row('RAVEL', 'PTX1', { 5: { formula: 'A1', result: 'PANAMÁ' }, 6: { richText: [{ text: 'FL-' }, { text: 'PANAMA' }] } })]);
    expect(rows[0]).toMatchObject({ country: 'PANAMÁ', holder: 'FL-PANAMA' });
  });
});

describe('customer matching', () => {
  it('ignores accents, punctuation and legal suffixes', () => {
    expect(customerKey('Hospimedikka Cía. Ltda.')).toBe('HOSPIMEDIKKA');
    expect(sameCustomer('REFANIC', 'C00123 - REFANIC S.A.')).toBe(true);
    expect(sameCustomer('PISA COLOMBIA', 'PISA FARMACEUTICA DE COLOMBIA S.A.S.')).toBe(true);
    expect(sameCustomer('PISA COLOMBIA', 'PISA ECUADOR')).toBe(false);
    expect(sameCustomer('REFANIC', '')).toBe(false);
  });
});

describe('what the master proposes', () => {
  const { rows } = parseMasterSheet([
    HEADER,
    row('REFANIC', 'PTAM0157'),
    row('REFANIC', 'PTCP0157'),
    row('CORVAL', 'PTAZ0155A', { 3: 'CAJA X 1', 4: 'FCA', 5: 'PERU', 10: 'CALLAO' }),
    row('GABAME', 'PTAZ0155A', { 3: 'CAJA X 1', 4: 'EXW', 5: 'MEXICO', 10: 'MANZANILLO' }),
  ]);

  it('customer: country and Incoterm when all its products agree', () => {
    expect(fillForCustomer(rows, 'C1 - REFANIC S.A.')).toEqual({ customer: 'REFANIC', country: 'NICARAGUA', incoterm: 'CIP' });
    expect(fillForCustomer(rows, 'Otro cliente')).toBeNull();
  });

  it('item: the row of the chosen customer; without customer only what all its customers share', () => {
    expect(fillForItem(rows, 'PTAM0157 - AMPICILINA', 'REFANIC')).toMatchObject({ presentation: 'CAJA X 10', holder: 'FL-NICARAGUA', unitsPerBox: '1000' });
    expect(fillForItem(rows, 'PTAZ0155A', 'GABAME')).toMatchObject({ incoterm: 'EXW', country: 'MEXICO' });
    expect(fillForItem(rows, 'PTAZ0155A')).toEqual({ presentation: 'CAJA X 1' });
    expect(fillForItem(rows, 'NOEXISTE')).toBeNull();
  });

  it('never proposes the country, Incoterm or holder of another customer', () => {
    // PTAM0157 is only REFANIC's; the person chose CORVAL.
    const fill = fillForItem(rows, 'PTAM0157 - AMPICILINA', 'C9 - CORVAL S.A.C.');
    expect(fill).toEqual({ presentation: 'CAJA X 10' });
    expect(fill).not.toHaveProperty('country');
    expect(fill).not.toHaveProperty('holder');
  });
});
