import { describe, expect, it } from 'vitest';
import { buildApprovalMovements, minutesToHoursText, toOrdinaryConcept } from '../overtimeApproval';

const base = { previousType: null, previouslyAuthorized: false, overtimeConcept: 'ED', minutes: 90 } as const;

describe('buildApprovalMovements (réplica de Extra.Aprobar de CronoSeg)', () => {
  it('primera aprobación: concepto de la extra + HEA y descuenta HEP sin enlazar la extra', () => {
    expect(buildApprovalMovements({ ...base, newType: 1 })).toEqual([
      { conceptCode: 'ED', minutes: 90, linkOvertime: true },
      { conceptCode: 'HEA', minutes: 90, linkOvertime: true },
      { conceptCode: 'HEP', minutes: -90, linkOvertime: false },
    ]);
  });

  it('primera vez no aprobada: HEN y descuenta HEP', () => {
    expect(buildApprovalMovements({ ...base, newType: 0 }).map((r) => [r.conceptCode, r.minutes])).toEqual([
      ['HEN', 90],
      ['HEP', -90],
    ]);
  });

  it('primera vez normal: D; día normal: equivalente ordinario', () => {
    expect(buildApprovalMovements({ ...base, newType: 2 })[0]).toMatchObject({ conceptCode: 'D', minutes: 90 });
    expect(buildApprovalMovements({ ...base, overtimeConcept: 'EN', newType: 3 })[0]).toMatchObject({ conceptCode: 'N' });
  });

  it('sin cambio de tipo y ya autorizada: no mueve conceptos', () => {
    expect(buildApprovalMovements({ ...base, previousType: 1, previouslyAuthorized: true, newType: 1 })).toEqual([]);
  });

  it('de no aprobada a aprobada: concepto + HEA y resta HEN', () => {
    const r = buildApprovalMovements({ ...base, previousType: 0, previouslyAuthorized: true, newType: 1 });
    expect(r.map((x) => [x.conceptCode, x.minutes])).toEqual([
      ['ED', 90],
      ['HEA', 90],
      ['HEN', -90],
    ]);
  });

  it('de aprobada a no aprobada replica el comportamiento actual (no resta HEA)', () => {
    const r = buildApprovalMovements({ ...base, previousType: 1, previouslyAuthorized: true, newType: 0 });
    expect(r.map((x) => [x.conceptCode, x.minutes])).toEqual([
      ['HEN', 90],
      ['ED', -90],
      ['HEA', 90],
    ]);
  });

  it('trunca minutos fraccionarios', () => {
    expect(buildApprovalMovements({ ...base, minutes: 45.9, newType: 0 })[0].minutes).toBe(45);
  });
});

describe('utilidades', () => {
  it('formatea HH:mm con signo', () => {
    expect(minutesToHoursText(90)).toBe('01:30');
    expect(minutesToHoursText(-5)).toBe('-00:05');
  });
  it('convierte extras a ordinario', () => {
    expect(toOrdinaryConcept('EFN')).toBe('FN');
    expect(toOrdinaryConcept(null)).toBe('D');
  });
});
