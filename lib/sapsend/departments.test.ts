import { describe, expect, it } from 'vitest';
import { isSapsendDepartment, sapsendDepartmentName, sapsendDepartmentsByName } from './departments';

const RYAN = 2;
const OLP = 3;
const FARMALOGICA = 1;

describe('SAPSEND departments by company', () => {
  it('Ryan has its own names from 14 on, and 20 to 22', () => {
    expect(sapsendDepartmentName(14, RYAN)).toBe('CONTROL DE CALIDAD');
    expect(sapsendDepartmentName(14, FARMALOGICA)).toBe('CARTERA');
    for (const id of [20, 21, 22]) {
      expect(isSapsendDepartment(id, RYAN)).toBe(true);
      expect(isSapsendDepartment(id, FARMALOGICA)).toBe(false);
    }
  });

  it('OLP only differs in 19; 1 to 13 are the same everywhere', () => {
    expect(sapsendDepartmentName(19, OLP)).toBe('COMERCIO EXTERIOR E INTERIOR');
    expect(sapsendDepartmentName(18, OLP)).toBe(sapsendDepartmentName(18, FARMALOGICA));
    for (let id = 1; id <= 13; id++) expect(isSapsendDepartment(id, RYAN)).toBe(true);
  });

  it('lists each id once, by name', () => {
    const list = sapsendDepartmentsByName(RYAN);
    expect(list).toHaveLength(22);
    expect(new Set(list.map((d) => d.id)).size).toBe(22);
    expect(sapsendDepartmentsByName(OLP)).toHaveLength(19);
  });
});
