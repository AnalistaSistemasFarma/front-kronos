import { describe, expect, it } from 'vitest';
import { agoText, fillEmpty, lastRequestOf, previewOf, suggestProcesses, valuesFromSaved, type PastRequest } from '../requestMemory';
import type { ProcessOption } from '../processSearch';
import type { FormField } from '../requestForm';

const NOW = Date.parse('2026-12-30T12:00:00Z');
const daysAgo = (n: number) => new Date(NOW - n * 86_400_000).toISOString();

const process = (value: string, name: string, categoryId = '1'): ProcessOption => ({ value, name, categoryId, category: 'Talento', blocked: false });
const PROCESSES = [process('10', 'Permiso'), process('11', 'Vacaciones'), process('12', 'Certificado'), process('20', 'Compra', '2')];

let next = 1;
const request = (name: string, createdAt: string, extra: Partial<PastRequest> = {}): PastRequest => ({
  id: next++,
  id_company: 1,
  id_category: name === 'Compra' ? 2 : 1,
  process: name,
  subject: `Asunto ${name}`,
  created_at: createdAt,
  ...extra,
});

describe('suggestProcesses', () => {
  it('orders by recent uses, then by the latest one', () => {
    const requests = [
      // Many uses, all old: they count half.
      request('Vacaciones', daysAgo(200)),
      request('Vacaciones', daysAgo(210)),
      request('Vacaciones', daysAgo(220)),
      // Two recent uses.
      request('Permiso', daysAgo(5)),
      request('Permiso', daysAgo(10)),
      request('Certificado', daysAgo(1)),
      request('Certificado', daysAgo(40)),
    ];
    const result = suggestProcesses(PROCESSES, requests, '1', 4, NOW);
    expect(result.map((p) => p.name)).toEqual(['Certificado', 'Permiso', 'Vacaciones']);
    expect(result[0]).toMatchObject({ uses: 2, lastAt: daysAgo(1) });
    expect(result[2].uses).toBe(3);
  });

  it('only counts the company asked for and processes still offered', () => {
    const requests = [request('Permiso', daysAgo(1), { id_company: 2 }), request('Retirado', daysAgo(1)), request('Compra', daysAgo(2))];
    expect(suggestProcesses(PROCESSES, requests, '1', 4, NOW).map((p) => p.name)).toEqual(['Compra']);
  });

  it('keeps the maximum', () => {
    const requests = PROCESSES.map((p) => request(p.name, daysAgo(1)));
    expect(suggestProcesses(PROCESSES, requests, '1', 2, NOW)).toHaveLength(2);
  });
});

describe('lastRequestOf', () => {
  it('returns the latest request of that process in the company', () => {
    const old = request('Permiso', daysAgo(30));
    const latest = request('Permiso', daysAgo(2), { subject: 'Permiso médico' });
    const other = request('Permiso', daysAgo(1), { id_company: 2 });
    expect(lastRequestOf([old, latest, other], '1', { categoryId: '1', name: 'Permiso' })).toBe(latest);
    expect(lastRequestOf([old], '1', { categoryId: '1', name: 'Vacaciones' })).toBeNull();
  });
});

describe('valuesFromSaved', () => {
  const field = (id: number, field_type: string, options: { id: number; option_label: string }[] = []): FormField => ({ id, field_label: `F${id}`, field_type, required: false, options, conditions: [] });
  const fields = [field(1, 'select', [{ id: 7, option_label: 'Sí' }]), field(2, 'text'), field(3, 'table'), field(4, 'orion_signature')];

  it('maps options, texts and tables, and drops what no longer fits', () => {
    const values = valuesFromSaved(fields, [
      { id_form_field: 1, id_option: 7 },
      { id_form_field: 2, value_text: 'Bogotá' },
      { id_form_field: 3, value_text: JSON.stringify({ rows: [{ a: '1' }] }) },
      { id_form_field: 4, value_text: '{"signers":[]}' },
      { id_form_field: 99, value_text: 'campo retirado' },
    ]);
    expect(values).toEqual({ 1: 7, 2: 'Bogotá', 3: [{ a: '1' }] });
  });

  it('drops an option that the field no longer has', () => {
    expect(valuesFromSaved(fields, [{ id_form_field: 1, id_option: 8 }])).toEqual({});
  });
});

describe('fillEmpty', () => {
  it('never replaces what the person wrote', () => {
    expect(fillEmpty({ 1: 'mío', 2: '', 3: [] }, { 1: 'antes', 2: 'antes', 3: [{ a: '1' }], 4: 5 })).toEqual({ 1: 'mío', 2: 'antes', 3: [{ a: '1' }], 4: 5 });
  });
});

describe('agoText', () => {
  it('says how long ago in Spanish', () => {
    expect(agoText(daysAgo(0), NOW)).toBe('hoy');
    expect(agoText(daysAgo(1), NOW)).toBe('ayer');
    expect(agoText(daysAgo(5), NOW)).toBe('hace 5 días');
    expect(agoText(daysAgo(65), NOW)).toBe('hace 2 meses');
    expect(agoText(daysAgo(800), NOW)).toBe('hace 2 años');
    expect(agoText('sin fecha', NOW)).toBe('');
  });
});

describe('previewOf', () => {
  it('says what the process asks for and how often the person asked for it', () => {
    const preview = previewOf(
      { categoryId: '1', name: 'Permiso', description: '  ' },
      [
        { file_label: 'Carta', required: 1, conditions: [] },
        { file_label: 'Incapacidad', required: true, conditions: [4] },
        { file_label: 'Soporte', required: 0 },
      ],
      [
        { field_label: 'Observaciones', field_type: 'text', required: false },
        { field_label: 'Fecha', field_type: 'date', required: true },
        { field_label: 'Firma', field_type: 'orion_signature', required: true },
      ],
      [request('Permiso', daysAgo(3)), request('Permiso', daysAgo(9)), request('Permiso', daysAgo(1), { id_company: 2 })],
      '1'
    );
    expect(preview).toEqual({
      description: undefined,
      documents: [
        { label: 'Carta', required: true, conditional: false },
        { label: 'Incapacidad', required: true, conditional: true },
        { label: 'Soporte', required: false, conditional: false },
      ],
      fields: ['Fecha', 'Observaciones'],
      uses: 2,
      lastAt: daysAgo(3),
    });
  });

  it('does not confuse what could not be read with asking for nothing', () => {
    const permit = { categoryId: '1', name: 'Permiso' };
    expect(previewOf(permit, [{ file_label: 'Carta', required: 1 }], null, [], '1')).toMatchObject({ documents: [{ label: 'Carta' }], fields: null });
    expect(previewOf(permit, null, [], [], '1')).toMatchObject({ documents: null, fields: [] });
  });
});
