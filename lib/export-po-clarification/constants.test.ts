import { describe, expect, it } from 'vitest';
import { fieldArea, itemKey, taskArea } from './constants';

describe('export PO clarification helpers', () => {
  it('reads the area from the [Area] field prefix', () => {
    expect(fieldArea('[Planta] Acondicionamiento')).toEqual({ area: 'Planta', title: 'Acondicionamiento' });
    expect(fieldArea('[Garantía de Calidad] Fecha de liberación')).toEqual({
      area: 'Garantía de Calidad',
      title: 'Fecha de liberación',
    });
    expect(fieldArea('Observaciones de Comercial exterior')).toEqual({
      area: null,
      title: 'Observaciones de Comercial exterior',
    });
  });

  it('reads the area from the task name', () => {
    expect(taskArea('Planta · Acondicionamiento (marcación, lote y vencimiento)')).toBe('Planta');
    expect(taskArea('Cierre')).toBe('Cierre');
  });

  it('matches items by code regardless of format', () => {
    expect(itemKey('pt0001 - Acetaminofén')).toBe('PT0001');
    expect(itemKey(' PT0001 ')).toBe('PT0001');
    expect(itemKey({ ItemCode: 'pt0001', ItemName: 'X' })).toBe('PT0001');
    expect(itemKey(null)).toBe('');
  });
});
