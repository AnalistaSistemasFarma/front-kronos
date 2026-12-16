import { beforeEach, describe, expect, it, vi } from 'vitest';

// Virtual warehouses API with a simulated session and database: the user comes from the session, the
// company from the request, and it is checked against subprocess_user_company before any query.

const { getServerSession, grants, warehouseFindMany, warehouseFindFirst, sgcFindMany } = vi.hoisted(() => ({
  getServerSession: vi.fn(),
  grants: vi.fn(),
  warehouseFindMany: vi.fn(),
  warehouseFindFirst: vi.fn(),
  sgcFindMany: vi.fn(),
}));

vi.mock('next-auth', () => ({ getServerSession }));
vi.mock('../../auth/[...nextauth]/route', () => ({ authOptions: {} }));
vi.mock('../../../../lib/prisma', () => ({
  prisma: {
    subprocessUserCompany: { findMany: grants },
    warehouse: { findMany: warehouseFindMany, findFirst: warehouseFindFirst },
    sgcDocument: { findMany: sgcFindMany },
  },
}));

import { GET as list } from '../route';
import { GET as detail } from '../[id]/route';

const UNIDOSSIS = 11;
const grantRow = (idCompany: number, company: string, url = '/process/virtual-warehouses') => ({
  subprocess: { subprocess_url: url },
  companyUser: { company: { id_company: idCompany, company } },
});

function signedIn(rows = [grantRow(UNIDOSSIS, 'UNIDOSSIS')]) {
  getServerSession.mockResolvedValue({ user: { email: 'nicolas.rivera@gsslatam.com' } });
  grants.mockResolvedValue(rows);
}

const params = (id: string) => ({ params: Promise.resolve({ id }) });

const warehouseRow = {
  id_warehouse: 1,
  code: 'TOC-43A',
  name: 'Bodega Blitz Tocancipá',
  address: 'Parque Industrial Gran Sabana, bodega 43A',
  city: 'Tocancipá',
  plan_scale: '1:90',
  outline: '[[0,0],[80,0],[80,60],[0,60]]',
  wall_height_m: 8,
  notes: null,
  plans: [{ id_plan: 1, code: 'PN-067-1', title: 'Arquitectónico', kind: 'architectural', plan_scale: '1:90', plan_date: new Date('2026-10-13'), file_name: null, id_sgc_document: null }],
  zones: [
    {
      id_zone: 10,
      zone_number: 12,
      name: 'Cuarto frío',
      category: 'cold_chain',
      color: '#7FC4E0',
      polygon: '[[60,50],[65,50],[65,59],[60,59]]',
      height_m: 3.5,
      temperature: null,
      conditions: null,
      responsible_area: null,
      notes: null,
      is_approximate: false,
      documents: [
        { id_document: 77, label: null },
        { id_document: 78, label: null },
      ],
    },
    { id_zone: 11, zone_number: 13, name: 'Rota', category: 'cold_chain', color: '#7FC4E0', polygon: 'oops', height_m: 1, temperature: null, conditions: null, responsible_area: null, notes: null, is_approximate: false, documents: [] },
  ],
  racks: [],
  routes: [{ id_route: 5, route_type: 'personnel', name: 'Personal', color: '#FF0080', points: '[[1,1],[10,1]]', description: null, is_approximate: false }],
};

beforeEach(() => {
  vi.clearAllMocks();
});

describe('GET /api/virtual-warehouses', () => {
  it('answers 401 without a session and reads nothing', async () => {
    getServerSession.mockResolvedValue(null);
    const res = await list(new Request('http://x/api/virtual-warehouses'));
    expect(res.status).toBe(401);
    expect(grants).not.toHaveBeenCalled();
    expect(warehouseFindMany).not.toHaveBeenCalled();
  });

  it('lists only the companies of the grants, filtered by the session email and the subprocess', async () => {
    signedIn();
    const res = await list(new Request('http://x/api/virtual-warehouses'));
    expect(res.status).toBe(200);
    expect(res.headers.get('Cache-Control')).toContain('no-store');
    expect(await res.json()).toEqual({ companies: [{ idCompany: UNIDOSSIS, companyName: 'UNIDOSSIS' }] });
    expect(grants.mock.calls[0][0].where).toEqual({
      companyUser: { user: { email: 'nicolas.rivera@gsslatam.com', isActive: true } },
      subprocess: { subprocess_url: '/process/virtual-warehouses' },
    });
  });

  it('lists the warehouses of a company the person holds', async () => {
    signedIn();
    warehouseFindMany.mockResolvedValue([{ id_warehouse: 1, code: 'TOC-43A', name: 'Bodega', address: null, city: null }]);
    const res = await list(new Request(`http://x/api/virtual-warehouses?company=${UNIDOSSIS}`));
    expect(res.status).toBe(200);
    expect((await res.json()).warehouses).toEqual([{ id: 1, code: 'TOC-43A', name: 'Bodega', address: null, city: null }]);
    expect(warehouseFindMany.mock.calls[0][0].where).toEqual({ id_company: UNIDOSSIS, is_active: true });
  });

  it('answers 403 for another company and 400 for a bad company, without reading warehouses', async () => {
    signedIn();
    expect((await list(new Request('http://x/api/virtual-warehouses?company=3'))).status).toBe(403);
    expect((await list(new Request('http://x/api/virtual-warehouses?company=abc'))).status).toBe(400);
    expect(warehouseFindMany).not.toHaveBeenCalled();
  });

  it('a person without the subprocess gets an empty company list and 403 on any company', async () => {
    signedIn([grantRow(UNIDOSSIS, 'UNIDOSSIS', '/process/vitrina')]);
    expect(await (await list(new Request('http://x/api/virtual-warehouses'))).json()).toEqual({ companies: [] });
    expect((await list(new Request(`http://x/api/virtual-warehouses?company=${UNIDOSSIS}`))).status).toBe(403);
  });

  it('hides internal errors', async () => {
    signedIn();
    warehouseFindMany.mockRejectedValue(new Error('SQL timeout on 192.168.10.3'));
    const spy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const res = await list(new Request(`http://x/api/virtual-warehouses?company=${UNIDOSSIS}`));
    expect(res.status).toBe(500);
    expect(JSON.stringify(await res.json())).not.toContain('192.168');
    spy.mockRestore();
  });
});

describe('GET /api/virtual-warehouses/:id', () => {
  it('answers 401, 400, 403 and 404 in the right cases', async () => {
    getServerSession.mockResolvedValue(null);
    expect((await detail(new Request(`http://x/api/virtual-warehouses/1?company=${UNIDOSSIS}`), params('1'))).status).toBe(401);
    signedIn();
    expect((await detail(new Request('http://x/api/virtual-warehouses/1'), params('1'))).status).toBe(400);
    expect((await detail(new Request('http://x/api/virtual-warehouses/1?company=3'), params('1'))).status).toBe(403);
    expect((await detail(new Request(`http://x/api/virtual-warehouses/x?company=${UNIDOSSIS}`), params('x'))).status).toBe(400);
    warehouseFindFirst.mockResolvedValue(null);
    expect((await detail(new Request(`http://x/api/virtual-warehouses/99?company=${UNIDOSSIS}`), params('99'))).status).toBe(404);
  });

  it('scopes the warehouse by company and returns parsed geometry, dropping invalid rows', async () => {
    signedIn();
    warehouseFindFirst.mockResolvedValue(warehouseRow);
    sgcFindMany.mockResolvedValue([{ id_document: 77, code: 'UNI-LOG-PR-001', title: 'Cadena de frío' }]);
    const res = await detail(new Request(`http://x/api/virtual-warehouses/1?company=${UNIDOSSIS}`), params('1'));
    expect(res.status).toBe(200);
    expect(warehouseFindFirst.mock.calls[0][0].where).toEqual({ id_warehouse: 1, id_company: UNIDOSSIS, is_active: true });
    // SGC documents: same company, current only.
    expect(sgcFindMany.mock.calls[0][0].where).toEqual({ id_document: { in: [77, 78] }, id_company: UNIDOSSIS, status: 'vigente' });
    const { warehouse } = await res.json();
    expect(warehouse.outline).toHaveLength(4);
    expect(warehouse.zones).toHaveLength(1);
    expect(warehouse.zones[0]).toMatchObject({ number: 12, area: 45, documents: [{ id: 77, code: 'UNI-LOG-PR-001', href: '/process/sgc-documental/arbol?documento=77' }] });
    expect(warehouse.routes[0]).toMatchObject({ type: 'personnel', length: 9 });
    expect(warehouse.plans[0]).toMatchObject({ code: 'PN-067-1', date: '2026-10-13' });
    expect(warehouse.invalidRows).toBe(1);
  });
});
