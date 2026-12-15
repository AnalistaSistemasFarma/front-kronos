import { describe, expect, it } from 'vitest';
import { COLOMBIA_MAP } from '../colombiaMap';
import { DEPARTMENT_NAMES, DEPARTMENT_ZONE, cityDepartment, departmentZone, normalizeCity, summarizeRegions } from '../regions';

describe('Biomedical regions', () => {
  it('maps the inventory cities to their department, whatever the accents or case', () => {
    expect(normalizeCity('  Bogotá D.C. ')).toBe('bogota');
    expect(cityDepartment('BOGOTÁ')).toBe('11');
    expect(cityDepartment('Santa fé de Antioquia')).toBe('05');
    expect(cityDepartment('Itagui')).toBe('05');
    expect(cityDepartment('San Vicente Chucuri')).toBe('68');
    expect(cityDepartment('Ipiales')).toBe('52');
    expect(cityDepartment('Aguachica')).toBe('20');
    expect(cityDepartment('Atlantis')).toBeNull();
    expect(departmentZone('08')).toBe('Costa');
    expect(departmentZone('76')).toBe('Occidente');
    expect(departmentZone(null)).toBeNull();
  });

  it('every map department has a name and a zone', () => {
    for (const d of COLOMBIA_MAP.departments) {
      expect(DEPARTMENT_NAMES[d.code], d.code).toBeTruthy();
      expect(DEPARTMENT_ZONE[d.code], d.code).toBeTruthy();
      expect(d.d.startsWith('M')).toBe(true);
    }
    expect(COLOMBIA_MAP.departments).toHaveLength(32);
  });

  it('groups by department and zone and reports unknown cities and equipment without a city', () => {
    const s = summarizeRegions([
      { city: 'Bogotá', status: 'distribuido', count: 10 },
      { city: 'Bogotá', status: 'bodega', count: 5 },
      { city: 'Soacha', status: 'distribuido', count: 2 },
      { city: 'Cali', status: 'distribuido', count: 4 },
      { city: 'Pasto', status: 'devuelto', count: 1 },
      { city: 'Gotham', status: 'bodega', count: 3 },
      { city: '', status: 'bodega', count: 2 },
      { city: 'No aplica', status: 'bodega', count: 1 },
    ]);
    expect(s.total).toBe(28);
    expect(s.withoutCity).toBe(3);
    expect(s.unknownCities).toEqual([{ city: 'Gotham', total: 3 }]);
    expect(s.departments[0]).toMatchObject({ code: '11', name: 'Bogotá D.C.', zone: 'Centro', total: 15 });
    expect(Object.values(s.departments[0]!.byStatus)).toEqual([10, 5]);
    expect(Object.fromEntries(s.zones.map((z) => [z.zone, z.total]))).toEqual({ Costa: 0, Santander: 0, Antioquia: 0, Centro: 17, Occidente: 5 });
    expect(s.departments.find((d) => d.code === '52')?.cities).toEqual([{ city: 'Pasto', total: 1 }]);
  });
});
