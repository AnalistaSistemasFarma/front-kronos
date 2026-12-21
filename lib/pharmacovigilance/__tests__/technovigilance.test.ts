import { describe, expect, it } from 'vitest';
import { VIGILANCE_PROGRAMS, isVigilanceModuleKey, programFromParam } from '../constants';
import { groupBySection, isSeriousAnswer, minimalDescription, sectionOf, summarize } from '../fields';

// Technovigilance (medical devices, 2026-12-20): same case rules, its own labels.

describe('programs', () => {
  it('knows both programs and defaults to pharmacovigilance', () => {
    expect(isVigilanceModuleKey('technovigilance')).toBe(true);
    expect(isVigilanceModuleKey('x')).toBe(false);
    expect(programFromParam('technovigilance')).toBe('technovigilance');
    expect(programFromParam(null)).toBe('pharmacovigilance');
    expect(programFromParam('drop')).toBe('pharmacovigilance');
    expect(VIGILANCE_PROGRAMS.technovigilance.url).toBe('/process/request-general/technovigilance');
  });
});

describe('technovigilance form labels', () => {
  const values = [
    { label: 'Nombre del producto', value: 'Bomba elastomérica', displayOrder: 10 },
    { label: 'Fabricante', value: 'ACME', displayOrder: 11 },
    { label: 'Número de lote', value: 'L-9', displayOrder: 12 },
    { label: 'Serial del dispositivo', value: 'SN-1', displayOrder: 13 },
    { label: 'Desenlace del paciente', value: 'Hospitalización o prolongación de la hospitalización', displayOrder: 6 },
    { label: 'Fecha de aparición', value: '2026-12-18', displayOrder: 7 },
    { label: 'Descripción detallada', value: 'Fuga', displayOrder: 5 },
    { label: 'Nombre completo', value: 'Ana', displayOrder: 1 },
  ];

  it('summarizes product, batch, outcome and date', () => {
    expect(summarize(values)).toMatchObject({
      drug: 'Bomba elastomérica',
      batch: 'L-9',
      seriousness: 'Hospitalización o prolongación de la hospitalización',
      serious: true,
      eventDate: '2026-12-18',
    });
  });

  it('treats «Ninguno de los anteriores» and «No aplica» as not serious', () => {
    expect(isSeriousAnswer('Ninguno de los anteriores')).toBe(false);
    expect(isSeriousAnswer('No aplica')).toBe(false);
  });

  it('places device fields in the device section with technovigilance titles', () => {
    expect(sectionOf('Serial del dispositivo')).toBe('drug');
    expect(sectionOf('Modelo o referencia')).toBe('drug');
    expect(sectionOf('Desenlace del evento o incidente')).toBe('event');
    expect(sectionOf('¿Hace parte de una institución?')).toBe('reporter');
    const groups = groupBySection(values, 'technovigilance');
    expect(groups.find((g) => g.key === 'drug')?.title).toBe('Dispositivo médico involucrado');
    expect(groups.find((g) => g.key === 'event')?.title).toBe('Evento o incidente');
    // Pharmacovigilance keeps its own titles.
    expect(groupBySection(values).find((g) => g.key === 'drug')?.title).toBe('Medicamento sospechoso');
  });

  it('writes a minimal description that points to the technovigilance module', () => {
    const text = minimalDescription({ drug: 'Bomba', seriousness: 'No' }, 'technovigilance');
    expect(text).toContain('Producto: Bomba');
    expect(text).toContain('Solicitudes Tecnovigilancia');
    expect(minimalDescription({ drug: 'X', seriousness: null })).toContain('Solicitudes Farmacovigilancia');
  });
});
