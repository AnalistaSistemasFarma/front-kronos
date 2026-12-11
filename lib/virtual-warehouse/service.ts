import 'server-only';
import type { PrismaClient } from '../../app/generated/prisma';
import { WAREHOUSE_SUBPROCESS_URL, sgcDocumentHref } from './constants';
import { parsePolygon } from './geometry';
import {
  mapPlan,
  mapRack,
  mapRoute,
  mapZone,
  resolveWarehouseAccess,
  type WarehouseCompanyAccess,
  type WarehouseDetail,
  type WarehouseSummary,
  type ZoneDocumentDto,
} from './rules';

/**
 * Virtual warehouses — database access (read only). Every query is scoped by the company that the
 * API already checked against the person's grants; nothing here trusts a company id on its own.
 */
export type WarehouseDb = Pick<PrismaClient, 'subprocessUserCompany' | 'user' | 'warehouse' | 'sgcDocument'>;

export async function getWarehouseAccessForUser(db: WarehouseDb, email: string): Promise<WarehouseCompanyAccess[]> {
  const grants = await db.subprocessUserCompany.findMany({
    where: {
      companyUser: { user: { email, isActive: true } },
      subprocess: { subprocess_url: WAREHOUSE_SUBPROCESS_URL },
    },
    select: {
      subprocess: { select: { subprocess_url: true } },
      companyUser: { select: { company: { select: { id_company: true, company: true } } } },
    },
  });
  return resolveWarehouseAccess(
    grants.map((g) => ({
      subprocessUrl: g.subprocess.subprocess_url,
      idCompany: g.companyUser.company.id_company,
      companyName: g.companyUser.company.company,
    }))
  );
}

export async function listWarehouses(db: WarehouseDb, idCompany: number): Promise<WarehouseSummary[]> {
  const rows = await db.warehouse.findMany({
    where: { id_company: idCompany, is_active: true },
    select: { id_warehouse: true, code: true, name: true, address: true, city: true },
    orderBy: { name: 'asc' },
  });
  return rows.map((r) => ({ id: r.id_warehouse, code: r.code, name: r.name, address: r.address, city: r.city }));
}

/** Full warehouse of THAT company, or null (another company's id answers the same as a missing one). */
export async function getWarehouseDetail(db: WarehouseDb, idCompany: number, idWarehouse: number): Promise<WarehouseDetail | null> {
  const w = await db.warehouse.findFirst({
    where: { id_warehouse: idWarehouse, id_company: idCompany, is_active: true },
    include: {
      plans: { orderBy: [{ sort_order: 'asc' }, { id_plan: 'asc' }] },
      zones: { orderBy: { zone_number: 'asc' }, include: { documents: true } },
      racks: { orderBy: { code: 'asc' } },
      routes: { orderBy: [{ sort_order: 'asc' }, { id_route: 'asc' }] },
    },
  });
  if (!w) return null;

  // Linked SGC documents: only current ones of the same company are shown.
  const docIds = [...new Set(w.zones.flatMap((z) => z.documents.map((d) => d.id_document)))];
  const docs = docIds.length
    ? await db.sgcDocument.findMany({
        where: { id_document: { in: docIds }, id_company: idCompany, status: 'vigente' },
        select: { id_document: true, code: true, title: true },
      })
    : [];
  const docById = new Map(docs.map((d) => [d.id_document, d]));

  let invalidRows = 0;
  const zones = w.zones.flatMap((z) => {
    const documents: ZoneDocumentDto[] = z.documents.flatMap((link) => {
      const doc = docById.get(link.id_document);
      return doc ? [{ id: doc.id_document, code: doc.code, title: link.label?.trim() || doc.title, href: sgcDocumentHref(doc.id_document) }] : [];
    });
    const dto = mapZone(z, documents);
    if (!dto) invalidRows++;
    return dto ? [dto] : [];
  });
  const racks = w.racks.flatMap((r) => {
    const dto = mapRack(r);
    if (!dto) invalidRows++;
    return dto ? [dto] : [];
  });
  const routes = w.routes.flatMap((r) => {
    const dto = mapRoute(r);
    if (!dto) invalidRows++;
    return dto ? [dto] : [];
  });
  const outline = parsePolygon(w.outline);
  if (!outline) invalidRows++;

  return {
    id: w.id_warehouse,
    code: w.code,
    name: w.name,
    address: w.address,
    city: w.city,
    scale: w.plan_scale,
    wallHeight: w.wall_height_m,
    outline: outline ?? [],
    notes: w.notes,
    plans: w.plans.map(mapPlan),
    zones,
    racks,
    routes,
    invalidRows,
  };
}
