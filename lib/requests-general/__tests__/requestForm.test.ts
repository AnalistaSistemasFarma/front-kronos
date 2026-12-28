import { describe, expect, it } from 'vitest';
import { EMPTY_REQUEST_FORM, formLabels, formValuesPayload, hasFormContent, requestFormErrors, visibleFieldsOf, visibleFilesOf, withoutHiddenValues, type FieldValue, type FieldValues, type FormField, type RequestFormData, type RequiredFile } from '../requestForm';
import { recordedRequestForm } from './fixtures/recordedRequestForm';

const field = (id: number, field_type: string, required: boolean, conditions: number[] = [], extra: Partial<FormField> = {}): FormField => ({ id, field_label: `Campo ${id}`, field_type, required, options: [], conditions, ...extra });
const table = JSON.stringify({ columns: [{ key: 'a', label: 'A', type: 'text', required: true }, { key: 'b', label: 'B', type: 'money', required: false }, { key: 'c', label: 'C', type: 'yesno', required: false }] });
const FIELDS: FormField[] = [
  field(1, 'select', true, [], { options: [{ id: 51, option_label: 'x' }, { id: 52, option_label: 'y' }] }),
  field(2, 'text', true, [52]),
  field(3, 'select', false, [51], { options: [{ id: 61, option_label: 'z' }] }),
  field(4, 'url', false, [61, 52]),
  field(5, 'money', true),
  field(6, 'table', true, [], { config_json: table }),
  field(7, 'table', false, [51], { config_json: 'broken' }),
  field(8, 'orion_signature', true),
  field(9, 'yesno', true),
  field(10, 'sap_items', false),
  field(11, 'number', true, [61]),
];
const FILES: RequiredFile[] = [
  { id: 71, file_label: 'Uno', required: true, conditions: [] },
  { id: 72, file_label: 'Dos', required: true, conditions: [51, 61] },
  { id: 73, file_label: 'Tres', required: false, conditions: [52] },
];
const VALUES: Record<number, (FieldValue | undefined)[]> = {
  1: [undefined, 51, 52, '51'],
  2: [undefined, '', 'texto', '   '],
  3: [undefined, 61],
  4: [undefined, 'ftp://x', ' https://x.co/a ', 'https://con espacio'],
  5: [undefined, 0, 1500, '1500.5'],
  6: [undefined, [], [{}], [{ a: ' ' }, { a: 'x', b: 0 }], [{ b: 3 }], [{ a: 'x', c: false }, {}]],
  7: [undefined, [{ a: 'x' }]],
  8: [undefined, 'firma'],
  9: [undefined, 'Sí', 'No'],
  10: [undefined, 'P1 - Nombre'],
  11: [undefined, 0, 12],
};
const TEXTS = ['', '   ', 'corto', '  123456789 ', 'Texto suficiente'];

/** Same combinations in every run. */
function random(seed: number) {
  let n = seed;
  return (size: number) => {
    n = (n * 1103515245 + 12345) % 2147483648;
    return Math.floor((n / 2147483648) * size);
  };
}

describe('the rules give the same answers as the recorded form', () => {
  it('in 20,000 combinations of answers, texts and documents', () => {
    const pick = random(20261226);
    const outcomes = { valid: 0, invalid: 0, pruned: 0 };
    for (let i = 0; i < 20_000; i += 1) {
      const values: FieldValues = {};
      for (const [id, options] of Object.entries(VALUES)) {
        const value = options[pick(options.length)];
        if (value !== undefined) values[Number(id)] = value;
      }
      // Half of the runs start from a complete form, so valid ones are common too.
      if (i % 2) Object.assign(values, { 1: 52, 2: 'texto', 5: 1500, 6: [{ a: 'x' }], 9: 'Sí' });
      const choice = (list: string[], full: string) => (i % 2 && pick(4) > 0 ? full : list[pick(list.length)]);
      const data: RequestFormData = {
        ...EMPTY_REQUEST_FORM,
        company: choice(['', '3'], '3'),
        category: choice(['', '11'], '11'),
        process: choice(['', '102', '4'], '102'),
        subject: choice(TEXTS, 'Asunto'),
        descripcion: choice(TEXTS, 'Texto suficiente'), // english-check-ignore: legacy API field
      };
      const filesByDoc: Record<number, unknown[]> = {};
      for (const f of FILES) if (pick(3) > 0) filesByDoc[f.id] = pick(4) > 0 ? [{}] : [];

      const recorded = recordedRequestForm(data, FIELDS, FILES, values, filesByDoc);
      const { visibleFields, selectedOptionIds } = visibleFieldsOf(FIELDS, values);
      const visibleFiles = visibleFilesOf(FILES, selectedOptionIds);
      const errors = requestFormErrors({ data, visibleFields, values, visibleFiles, filesByDoc });
      expect(visibleFields.map((f) => f.id)).toEqual(recorded.visibleFieldIds);
      expect(visibleFiles.map((f) => f.id)).toEqual(recorded.visibleFileIds);
      expect(JSON.stringify(errors)).toBe(JSON.stringify(recorded.errors));
      expect(Object.keys(errors).length === 0).toBe(recorded.valid);
      expect(JSON.stringify(formValuesPayload(visibleFields, values))).toBe(JSON.stringify(recorded.formValues));
      const pruned = withoutHiddenValues(FIELDS, values);
      expect(pruned).toEqual(recorded.pruned);
      if (pruned === values) expect(recorded.pruned).toBe(values);
      else outcomes.pruned += 1;
      outcomes[recorded.valid ? 'valid' : 'invalid'] += 1;
    }
    // The comparison covered both answers, not only forms with errors.
    expect(outcomes.valid).toBeGreaterThan(500);
    expect(outcomes.invalid).toBeGreaterThan(500);
    expect(outcomes.pruned).toBeGreaterThan(500);
  });
});

describe('form helpers', () => {
  it('names the fields of process 4', () => {
    expect(formLabels('4')).toEqual({ subject: 'Cargo', description: 'Conocimientos - Experiencia' });
    expect(formLabels('')).toEqual({ subject: 'Asunto', description: 'Descripción Detallada' });
  });

  it('knows when closing would lose something', () => {
    expect(hasFormContent({ ...EMPTY_REQUEST_FORM, company: '3' }, {}, 0)).toBe(false);
    expect(hasFormContent({ ...EMPTY_REQUEST_FORM, subject: ' x' }, {}, 0)).toBe(true);
    expect(hasFormContent(EMPTY_REQUEST_FORM, { 1: 51 }, 0)).toBe(true);
    expect(hasFormContent(EMPTY_REQUEST_FORM, {}, 1)).toBe(true);
  });
});
