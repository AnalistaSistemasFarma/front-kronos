import { describe, expect, it } from 'vitest';
import { autofillFields, headerUpdates, parseAutofill, rowUpdates, valueForField } from '../autofill';
import type { FormField } from '../requestForm';

// 2026-12-28: choosing the customer and the items proposes the rest of the clarification; never overwrites.

const customerRule = { source: 'export_customer_product', role: 'customer', fill: { ['País']: 'country', Incoterm: 'incoterm', 'Lugar de entrega (puerto o aeropuerto)': 'destination' } };
const itemRule = { source: 'export_customer_product', role: 'item', match: 'articulo', columns: { presentacion: 'presentation', titular: 'holder' } };

const fields: FormField[] = [
  { id: 1, field_label: 'Cliente', field_type: 'sap_business_partners', required: true, options: [], conditions: [], config_json: JSON.stringify({ autofill: customerRule }) },
  { id: 2, field_label: 'Incoterm', field_type: 'select', required: true, options: [{ id: 10, option_label: 'CIP' }, { id: 11, option_label: 'FCA' }], conditions: [] },
  { id: 3, field_label: 'País', field_type: 'select', required: true, options: [{ id: 20, option_label: 'México' }, { id: 21, option_label: 'Nicaragua' }], conditions: [] },
  { id: 4, field_label: 'Lugar de entrega (puerto o aeropuerto)', field_type: 'text', required: true, options: [], conditions: [] },
  { id: 5, field_label: 'Productos', field_type: 'table', required: true, options: [], conditions: [], config_json: JSON.stringify({ columns: [], autofill: itemRule }) },
];

describe('autofill', () => {
  it('reads only valid rules', () => {
    expect(parseAutofill(fields[0].config_json)?.role).toBe('customer');
    expect(parseAutofill(JSON.stringify({ autofill: { ...customerRule, source: 'other_table' } }))).toBeNull();
    expect(parseAutofill(JSON.stringify({ autofill: { ...itemRule, match: '' } }))).toBeNull();
    expect(parseAutofill('{bad')).toBeNull();
    expect(autofillFields(fields).map((f) => f.field.id)).toEqual([1, 5]);
  });

  it('matches list options without accents or case and leaves other types alone', () => {
    expect(valueForField(fields[2], 'MEXICO')).toBe(20);
    expect(valueForField(fields[2], 'COSTA RICA')).toBeUndefined();
    expect(valueForField(fields[3], ' PUERTO CORINTO. ')).toBe('PUERTO CORINTO.');
    expect(valueForField(fields[0], 'X')).toBeUndefined();
  });

  it('the customer fills only the empty header fields', () => {
    const rule = parseAutofill(fields[0].config_json)!;
    const found = { country: 'NICARAGUA', incoterm: 'CIP', destination: 'PUERTO CORINTO.' };
    expect(headerUpdates(fields, { 1: 'C1 - REFANIC' }, rule, found)).toEqual({ 2: 10, 3: 21, 4: 'PUERTO CORINTO.' });
    expect(headerUpdates(fields, { 2: 11, 4: 'Managua' }, rule, found)).toEqual({ 3: 21 });
  });

  it('each item fills the empty cells of its row and keeps what was typed', () => {
    const rule = parseAutofill(fields[4].config_json)!;
    const rows = [
      { ['articulo']: 'PTAM0157 - AMPICILINA', cantidad: 7370 },
      { ['articulo']: 'PTCP0157 - CEFEPIME', presentacion: 'CAJA X 5' },
      { ['articulo']: '' },
    ];
    const byItem = (item: unknown) => (String(item).startsWith('PT') ? { presentation: 'CAJA X 10', holder: 'FL-NICARAGUA' } : undefined);
    expect(rowUpdates(rows, rule, byItem)).toEqual([
      { ['articulo']: 'PTAM0157 - AMPICILINA', cantidad: 7370, presentacion: 'CAJA X 10', titular: 'FL-NICARAGUA' },
      { ['articulo']: 'PTCP0157 - CEFEPIME', presentacion: 'CAJA X 5', titular: 'FL-NICARAGUA' },
      { ['articulo']: '' },
    ]);
    expect(rowUpdates(rows, rule, () => undefined)).toBeNull();
  });
});
