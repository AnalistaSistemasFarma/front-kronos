/**
 * Virtual warehouses (2026-12-11) — module constants.
 *
 * PURE file (no database, no `server-only`): used by client components, API routes and tests.
 * Requested by Nicolás Rivera (SynerLink prod conversation 1, message 51903) from the plans of the
 * UNIDOSSIS warehouse in Tocancipá sent by Juan Mora. Regulatory module, sibling of the Vitrina:
 * zoomable 2D plan, 3D view and a guided walkthrough along the material and personnel routes.
 */

/** Page and permission (subprocess × company_user). */
export const WAREHOUSE_BASE_URL = '/process/virtual-warehouses';
export const WAREHOUSE_SUBPROCESS_URL = WAREHOUSE_BASE_URL;
export const WAREHOUSE_SUBPROCESS_NAME = 'Bodegas virtuales';
export const WAREHOUSE_MODULE_NAME = 'Bodegas virtuales';
/** Menu process that holds the subprocess (resolved by name in the SQL scripts). */
export const WAREHOUSE_PROCESS_NAME = 'Asuntos regulatorios';

/** Closed domains (same values as the CHECK constraints of migration 20261211190000_virtual_warehouses). */
export const ZONE_CATEGORIES = [
  'medical_devices',
  'medicines',
  'returns_rejections',
  'quality_inspection',
  'controlled_high_cost',
  'cold_chain',
  'conditioning',
  'offices_services',
  'general_storage',
] as const;
export type ZoneCategory = (typeof ZONE_CATEGORIES)[number];

export const ZONE_CATEGORY_LABEL: Record<ZoneCategory, string> = {
  medical_devices: 'Dispositivos y equipos médicos',
  medicines: 'Medicamentos',
  returns_rejections: 'Rechazo / devoluciones',
  quality_inspection: 'Inspección de calidad',
  controlled_high_cost: 'Controlados y alto costo',
  cold_chain: 'Cadena de frío',
  conditioning: 'Acondicionamiento',
  offices_services: 'Oficinas y servicios',
  general_storage: 'Estanterías generales',
};

/** Default colors of each category (each zone stores its own color; this is the fallback). */
export const ZONE_CATEGORY_COLOR: Record<ZoneCategory, string> = {
  medical_devices: '#8E5BC8',
  medicines: '#1F6FB5',
  returns_rejections: '#C9504B',
  quality_inspection: '#5BAA6E',
  controlled_high_cost: '#2F4A8A',
  cold_chain: '#7FC4E0',
  conditioning: '#E5A33B',
  offices_services: '#A3A3A3',
  general_storage: '#4A78A6',
};

export const ROUTE_TYPES = ['returns', 'receiving', 'conditioning_inbound', 'rejection', 'finished_goods', 'personnel'] as const;
export type RouteType = (typeof ROUTE_TYPES)[number];

export const ROUTE_TYPE_LABEL: Record<RouteType, string> = {
  returns: 'Devoluciones',
  receiving: 'Ingreso para recepción',
  conditioning_inbound: 'Ingreso para acondicionamiento',
  rejection: 'Rechazo',
  finished_goods: 'Producto terminado',
  personnel: 'Personal',
};

export const PLAN_KINDS = ['architectural', 'route', 'sketch_3d', 'other'] as const;
export type PlanKind = (typeof PLAN_KINDS)[number];

export const PLAN_KIND_LABEL: Record<PlanKind, string> = {
  architectural: 'Arquitectónico',
  route: 'Rutas',
  sketch_3d: 'Boceto 3D',
  other: 'Otro',
};

/** Geometry limits (meters). Same bounds as the CHECK constraints. */
export const WAREHOUSE_LIMITS = {
  maxSize: 1000,
  maxHeight: 30,
  maxPolygonPoints: 200,
  maxRoutePoints: 500,
} as const;

/** Walkthrough: walking speed (m/s at 1×), pause at each zone (s) and the allowed speed factors. */
export const WALK_SPEED_MPS = 1.4;
export const WALK_STOP_SECONDS = 2.5;
export const WALK_SPEEDS = [0.5, 1, 2, 4] as const;
/** Eye height of the first-person camera (m). */
export const WALK_EYE_HEIGHT = 1.65;

export function isZoneCategory(v: unknown): v is ZoneCategory {
  return typeof v === 'string' && (ZONE_CATEGORIES as readonly string[]).includes(v);
}

export function isRouteType(v: unknown): v is RouteType {
  return typeof v === 'string' && (ROUTE_TYPES as readonly string[]).includes(v);
}

export function isPlanKind(v: unknown): v is PlanKind {
  return typeof v === 'string' && (PLAN_KINDS as readonly string[]).includes(v);
}

/** Link to a controlled SGC document (document tree page, which reads `?documento=`). */
export function sgcDocumentHref(idDocument: number): string {
  return `/process/sgc-documental/arbol?documento=${idDocument}`;
}
