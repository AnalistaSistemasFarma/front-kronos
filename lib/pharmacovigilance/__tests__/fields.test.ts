import { describe, expect, it } from 'vitest';
import { groupBySection, isSeriousAnswer, minimalDescription, normalizeLabel, sectionOf, summarize } from '../fields';

describe('normalizeLabel', () => {
  it('ignores case, accents, question marks and extra spaces', () => {
    expect(normalizeLabel('  ¿Es un   evento SERIO? ')).toBe('es un evento serio');
    expect(normalizeLabel('Número de lote')).toBe('numero de lote');
    expect(normalizeLabel(null)).toBe('');
  });
});

describe('isSeriousAnswer', () => {
  it('treats «No», «Desconocido» and empty answers as not serious', () => {
    expect(isSeriousAnswer('No')).toBe(false);
    expect(isSeriousAnswer('Desconocido')).toBe(false);
    expect(isSeriousAnswer('')).toBe(false);
    expect(isSeriousAnswer(null)).toBe(false);
  });

  it('treats any seriousness criterion as serious', () => {
    expect(isSeriousAnswer('Causa la muerte')).toBe(true);
    expect(isSeriousAnswer('Hospitalización o prolongación de la misma')).toBe(true);
    expect(isSeriousAnswer('Sí')).toBe(true);
  });
});

describe('summarize', () => {
  const values = [
    { label: 'País', value: 'Colombia' },
    { label: 'Nombre del medicamento', value: 'Meropenem' },
    { label: 'Número de lote', value: 'L123' },
    { label: '¿Es un evento serio?', value: 'Pone en peligro/amenaza para la vida' },
    { label: 'Fecha del evento', value: '2026-12-01T00:00:00' },
    { label: 'Iniciales del paciente', value: 'J.P.' },
  ];

  it('extracts the inbox columns by label', () => {
    expect(summarize(values)).toEqual({
      drug: 'Meropenem',
      batch: 'L123',
      seriousness: 'Pone en peligro/amenaza para la vida',
      serious: true,
      eventDate: '2026-12-01',
      country: 'Colombia',
    });
  });

  it('does not mark as serious when the question was not answered', () => {
    expect(summarize([{ label: 'Nombre del medicamento', value: 'X' }]).serious).toBe(false);
  });
});

describe('sections', () => {
  it('places each field in its section', () => {
    expect(sectionOf('Municipio / distrito / comuna')).toBe('origin');
    expect(sectionOf('¿Está embarazada?')).toBe('patient');
    expect(sectionOf('Resultado del evento')).toBe('event');
    expect(sectionOf('Especifique otra vía de administración')).toBe('drug');
    expect(sectionOf('Medicamentos concomitantes')).toBe('history');
    expect(sectionOf('Correo electrónico del reportante')).toBe('reporter');
    expect(sectionOf('Campo nuevo')).toBe('other');
  });

  it('groups answered fields in section order and form order, skipping empty answers', () => {
    const groups = groupBySection([
      { label: 'Correo electrónico del reportante', value: 'a@b.co', displayOrder: 31 },
      { label: 'Edad', value: '34', displayOrder: 3 },
      { label: 'Iniciales del paciente', value: 'J.P.', displayOrder: 2 },
      { label: 'Peso (kg)', value: '', displayOrder: 4 },
    ]);
    expect(groups.map((g) => g.key)).toEqual(['patient', 'reporter']);
    expect(groups[0].fields.map((f) => f.label)).toEqual(['Iniciales del paciente', 'Edad']);
  });
});

describe('minimalDescription', () => {
  it('keeps only the drug and the seriousness, never patient data', () => {
    const text = minimalDescription({ drug: 'Meropenem', seriousness: 'No' });
    expect(text).toContain('Meropenem');
    expect(text).toContain('No');
    expect(text.length).toBeGreaterThanOrEqual(10);
  });

  it('still produces a valid description without answers', () => {
    expect(minimalDescription({ drug: null, seriousness: null }).length).toBeGreaterThanOrEqual(10);
  });
});
