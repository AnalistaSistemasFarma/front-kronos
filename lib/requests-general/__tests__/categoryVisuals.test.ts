import { describe, expect, it } from 'vitest';
import { IconCalculator, IconFolder, IconPill, IconScale, IconTruck } from '@tabler/icons-react';
import { categorySummary, categoryVisual } from '../categoryVisuals';

describe('categoryVisual', () => {
  it('finds the icon by words, without accents or capitals', () => {
    expect(categoryVisual('Abastecimiento y COMEX').icon).toBe(IconTruck);
    expect(categoryVisual('Contable').icon).toBe(IconCalculator);
    expect(categoryVisual('Jurídico').icon).toBe(IconScale);
    expect(categoryVisual('Juridico').icon).toBe(IconScale);
    expect(categoryVisual('Farmacovigilancia')).toEqual({ icon: IconPill, color: 'red' });
  });

  it('keeps the same color for an unknown category', () => {
    const first = categoryVisual('Bodega norte');
    expect(first.icon).toBe(IconFolder);
    expect(categoryVisual('Bodega norte').color).toBe(first.color);
  });
});

describe('categorySummary', () => {
  it('lists the processes in Spanish', () => {
    expect(categorySummary([])).toBe('');
    expect(categorySummary(['Permiso'])).toBe('Permiso');
    expect(categorySummary(['Permiso', 'Vacaciones'])).toBe('Permiso y Vacaciones');
    expect(categorySummary(['A', 'B', 'C'])).toBe('A, B y C');
    expect(categorySummary(['A', 'B', 'C', 'D', 'E'])).toBe('A, B, C y 2 más');
  });

  it('does not repeat a process with the same name', () => {
    expect(categorySummary(['Póliza', 'Póliza ', 'Contrato'])).toBe('Póliza y Contrato');
  });
});
