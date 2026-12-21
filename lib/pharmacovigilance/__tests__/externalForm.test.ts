import { describe, expect, it } from 'vitest';
import { dateBounds, dateError, isHiddenByAnswers, normalizeInitials, todayIso } from '../externalForm';

const answers = (map: Record<string, string>) => (pattern: RegExp) => {
  const key = Object.keys(map).find((k) => pattern.test(k));
  return key ? map[key] : null;
};

describe('pharmacovigilance external form rules', () => {
  it('hides the pregnancy question for a male patient or a small child', () => {
    expect(isHiddenByAnswers('¿Está embarazada?', answers({ Sexo: 'Masculino' }))).toBe(true);
    expect(isHiddenByAnswers('¿Está embarazada?', answers({ Sexo: 'Femenino', 'Grupo etario': 'Niño' }))).toBe(true);
    expect(isHiddenByAnswers('¿Está embarazada?', answers({ Sexo: 'Femenino', 'Grupo etario': 'Adulto' }))).toBe(false);
    expect(isHiddenByAnswers('¿Está embarazada?', answers({}))).toBe(false);
    expect(isHiddenByAnswers('Edad', answers({ Sexo: 'Masculino' }))).toBe(false);
  });

  it('keeps initials as up to 6 upper-case letters', () => {
    expect(normalizeInitials('p.a.f')).toBe('PAF');
    expect(normalizeInitials('Áñb 12cdefgh')).toBe('ANBCDE');
  });

  it('does not allow future dates and keeps the end of treatment after its start', () => {
    const now = new Date('2026-12-18T15:00:00Z');
    expect(todayIso(now)).toBe('2026-12-18');
    const start = dateBounds('Fecha de inicio del tratamiento', answers({}), now);
    expect(start).toEqual({ max: '2026-12-18' });
    expect(dateError('2026-12-19', start)).toMatch(/posterior a hoy/);
    expect(dateError('2026-12-18', start)).toBeNull();
    const end = dateBounds(
      'Fecha de finalización del tratamiento',
      answers({ 'Fecha de inicio del tratamiento': '2026-12-01' }),
      now
    );
    expect(end).toEqual({ min: '2026-12-01', max: '2026-12-18' });
    expect(dateError('2026-11-30', end)).toMatch(/anterior al inicio/);
    // A device expiry date can be in the future.
    const expiry = dateBounds('Fecha de vencimiento del dispositivo', answers({}), now);
    expect(expiry).toEqual({});
    expect(dateError('2028-01-01', expiry)).toBeNull();
  });
});
