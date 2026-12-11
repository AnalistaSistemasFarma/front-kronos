import { describe, expect, it } from 'vitest';
import { plainStatusLabel } from '../status-label';

describe('plainStatusLabel', () => {
  it('drops leading emoji and keeps the Spanish text', () => {
    expect(plainStatusLabel('🔍 Consultando SAP…')).toBe('Consultando SAP…');
    expect(plainStatusLabel('🤔 Leyendo su mensaje…')).toBe('Leyendo su mensaje…');
    expect(plainStatusLabel('👩‍💻 Revisando el archivo')).toBe('Revisando el archivo');
  });
  it('leaves plain labels and inner emoji alone', () => {
    expect(plainStatusLabel('Consultando SAP…')).toBe('Consultando SAP…');
    expect(plainStatusLabel('Paso 2 ✅ listo')).toBe('Paso 2 ✅ listo');
  });
  it('empty or only emoji is null', () => {
    expect(plainStatusLabel(null)).toBeNull();
    expect(plainStatusLabel('  ')).toBeNull();
    expect(plainStatusLabel('🔧')).toBeNull();
  });
});
