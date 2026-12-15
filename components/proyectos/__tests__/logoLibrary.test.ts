import { describe, expect, it } from 'vitest';
import { LIBRARY_GROUPS, suggestProjectIcon } from '../logoLibrary';

describe('automatic project logo', () => {
  it('picks the icon that matches the project topic', () => {
    expect(
      suggestProjectIcon(
        867,
        'Prueba — Mesa de discusión (PR #867, …)',
        'Prueba de la nueva pestaña Mesas: Mechita y Zoe discuten un tema por turnos.'
      ).key
    ).toBe('messages');
    expect(suggestProjectIcon(1, 'Comex Latam — Importaciones 2026').key).toBe('ship');
    expect(suggestProjectIcon(2, 'Inventario de bodega Funza').key).toBe('warehouse');
    expect(suggestProjectIcon(3, 'Facturas de proveedores').key).toBe('receipt');
    expect(suggestProjectIcon(4, 'Laboratorio de control de calidad').key).toBe('flask');
  });

  it('the name weighs more than the description', () => {
    expect(suggestProjectIcon(5, 'Tesorería', 'Revisar los envíos por camión').key).toBe('cash');
  });

  it('without a match: a stable neutral icon per project (no flicker between screens)', () => {
    const a = suggestProjectIcon(10, 'Zxq');
    expect(suggestProjectIcon(10, 'Zxq').key).toBe(a.key);
    expect(['briefcase', 'rocket', 'target', 'bulb', 'flag', 'star', 'sparkles', 'chart-bar']).toContain(a.key);
  });

  it('every library key is unique', () => {
    const keys = LIBRARY_GROUPS.flatMap((g) => g.icons.map((i) => i.key));
    expect(new Set(keys).size).toBe(keys.length);
  });
});
