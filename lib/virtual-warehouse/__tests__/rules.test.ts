import { describe, expect, it } from 'vitest';
import { WAREHOUSE_SUBPROCESS_URL, isPlanKind, isRouteType, isZoneCategory, sgcDocumentHref } from '../constants';
import { hasCompanyAccess, mapPlan, mapRack, mapRoute, mapZone, parsePositiveId, resolveWarehouseAccess, safeColor, WarehouseError, isWarehouseError } from '../rules';

describe('virtual warehouse access', () => {
  it('keeps only the companies where the person holds the subprocess, once each and sorted', () => {
    const access = resolveWarehouseAccess([
      { subprocessUrl: '/process/virtual-warehouses', idCompany: 11, companyName: 'UNIDOSSIS ' },
      { subprocessUrl: '/process/virtual-warehouses/', idCompany: 11, companyName: 'UNIDOSSIS' },
      { subprocessUrl: '/PROCESS/Virtual-Warehouses', idCompany: 3, companyName: 'ONELATAMPHARMA' },
      { subprocessUrl: '/process/vitrina', idCompany: 1, companyName: 'FARMALOGICA S.A.' },
      { subprocessUrl: null, idCompany: 2, companyName: 'LABORATORIOS RYAN' },
    ]);
    expect(access).toEqual([
      { idCompany: 3, companyName: 'ONELATAMPHARMA' },
      { idCompany: 11, companyName: 'UNIDOSSIS' },
    ]);
    expect(hasCompanyAccess(access, 11)).toBe(true);
    expect(hasCompanyAccess(access, 1)).toBe(false);
    expect(hasCompanyAccess(access, null)).toBe(false);
    expect(hasCompanyAccess([], 11)).toBe(false);
    expect(WAREHOUSE_SUBPROCESS_URL).toBe('/process/virtual-warehouses');
  });

  it('parses ids strictly', () => {
    expect(parsePositiveId('7')).toBe(7);
    expect(parsePositiveId(7)).toBe(7);
    for (const bad of ['0', '-1', '1.5', 'abc', '', null, undefined, '99999999999', '1;DROP']) expect(parsePositiveId(bad)).toBeNull();
  });

  it('recognizes its error type and domains', () => {
    expect(isWarehouseError(new WarehouseError('x', 400))).toBe(true);
    expect(isWarehouseError(new Error('x'))).toBe(false);
    expect(isZoneCategory('cold_chain')).toBe(true);
    expect(isZoneCategory('freezer')).toBe(false);
    expect(isRouteType('personnel')).toBe(true);
    expect(isRouteType('people')).toBe(false);
    expect(isPlanKind('route')).toBe(true);
    expect(isPlanKind(3)).toBe(false);
    expect(sgcDocumentHref(42)).toBe('/process/sgc-documental/arbol?documento=42');
  });
});

describe('virtual warehouse row mapping', () => {
  const zoneRow = {
    id_zone: 5,
    zone_number: 12,
    name: 'Cuarto frío',
    category: 'cold_chain',
    color: '#7fc4e0',
    polygon: '[[0,0],[5,0],[5,4],[0,4]]',
    height_m: 3.5,
    temperature: null,
    conditions: null,
    responsible_area: null,
    notes: 'n',
    is_approximate: false,
  };

  it('maps a zone, normalizing the color and computing the area', () => {
    const z = mapZone(zoneRow, [{ id: 1, code: 'C', title: 'T', href: '/x' }]);
    expect(z).toMatchObject({ id: 5, number: 12, category: 'cold_chain', color: '#7FC4E0', area: 20, height: 3.5, documents: [{ id: 1 }] });
    expect(mapZone({ ...zoneRow, color: 'red' })?.color).toBe('#7FC4E0'); // category fallback
    expect(mapZone({ ...zoneRow, polygon: '[[0,0]]' })).toBeNull();
    expect(mapZone({ ...zoneRow, category: 'freezer' })).toBeNull();
    expect(mapZone({ ...zoneRow, height_m: -2 })?.height).toBe(0);
  });

  it('maps racks and rejects empty sizes', () => {
    const row = { id_rack: 1, code: 'R-1', name: 'Estante', category: 'general_storage', color: null, x_m: 1, z_m: 2, width_m: 10, depth_m: 2, height_m: 6, rotation_deg: 0, levels: 5, notes: null, is_approximate: true };
    expect(mapRack(row)).toMatchObject({ x: 1, z: 2, width: 10, levels: 5, color: '#4A78A6', approximate: true });
    expect(mapRack({ ...row, width_m: 0 })).toBeNull();
    expect(mapRack({ ...row, category: 'x' })).toBeNull();
    expect(mapRack({ ...row, levels: 0 })?.levels).toBe(1);
  });

  it('maps routes with their length', () => {
    const row = { id_route: 3, route_type: 'rejection', name: 'Rechazo', color: '#ff80ff', points: '[[0,0],[3,4],[3,10]]', description: null, is_approximate: false };
    expect(mapRoute(row)).toMatchObject({ type: 'rejection', color: '#FF80FF', length: 11 });
    expect(mapRoute({ ...row, route_type: 'other' })).toBeNull();
    expect(mapRoute({ ...row, points: 'x' })).toBeNull();
    expect(mapRoute({ ...row, color: null })?.color).toBe('#888888');
  });

  it('maps plans with a safe kind and an ISO date', () => {
    const p = mapPlan({ id_plan: 1, code: 'PN-067-1', title: 'A', kind: 'architectural', plan_scale: '1:90', plan_date: new Date('2026-10-13T00:00:00Z'), file_name: 'a.pdf', id_sgc_document: null });
    expect(p).toMatchObject({ kind: 'architectural', date: '2026-10-13', scale: '1:90' });
    expect(mapPlan({ id_plan: 2, code: 'X', title: 'B', kind: 'weird', plan_scale: null, plan_date: null, file_name: null, id_sgc_document: 9 })).toMatchObject({ kind: 'other', date: null, sgcDocumentId: 9 });
    expect(safeColor(' #abcdef ', '#000000')).toBe('#ABCDEF');
  });
});
