/**
 * Virtual warehouses — PURE access rules and row mapping (no database, no network).
 *
 * Access follows the SynerLink pattern: subprocess × company_user (subprocess_user_company).
 * A person sees the warehouses of a company only when they hold the «Bodegas virtuales»
 * subprocess IN THAT company. The company always comes from the request and is checked here.
 */
import { WAREHOUSE_SUBPROCESS_URL, ZONE_CATEGORY_COLOR, isPlanKind, isRouteType, isZoneCategory, type PlanKind, type RouteType, type ZoneCategory } from './constants';
import { parsePolygon, parsePolyline, polygonArea, polylineLength, type Point } from './geometry';

export class WarehouseError extends Error {
  constructor(
    message: string,
    public readonly status: number
  ) {
    super(message);
    this.name = 'WarehouseError';
  }
}

export function isWarehouseError(e: unknown): e is WarehouseError {
  return e instanceof WarehouseError;
}

export interface WarehouseGrantRow {
  subprocessUrl: string | null | undefined;
  idCompany: number;
  companyName: string;
}

export interface WarehouseCompanyAccess {
  idCompany: number;
  companyName: string;
}

function normalizeUrl(url: string | null | undefined): string {
  return (url ?? '').trim().toLowerCase().replace(/\/+$/, '');
}

/** Companies where the person holds the subprocess, sorted by name, each once. */
export function resolveWarehouseAccess(rows: readonly WarehouseGrantRow[]): WarehouseCompanyAccess[] {
  const byCompany = new Map<number, WarehouseCompanyAccess>();
  for (const row of rows) {
    if (normalizeUrl(row.subprocessUrl) !== WAREHOUSE_SUBPROCESS_URL) continue;
    if (!byCompany.has(row.idCompany)) byCompany.set(row.idCompany, { idCompany: row.idCompany, companyName: row.companyName.trim() });
  }
  return [...byCompany.values()].sort((a, b) => a.companyName.localeCompare(b.companyName, 'es'));
}

export function hasCompanyAccess(access: readonly WarehouseCompanyAccess[], idCompany: number | null): boolean {
  return idCompany !== null && access.some((a) => a.idCompany === idCompany);
}

export function parsePositiveId(raw: unknown): number | null {
  if (raw === null || raw === undefined || raw === '') return null;
  const n = Number(raw);
  return Number.isInteger(n) && n > 0 && n <= 2_147_483_647 ? n : null;
}

// ---------------------------------------------------------------------------
// DTOs sent to the browser
// ---------------------------------------------------------------------------

export interface WarehouseSummary {
  id: number;
  code: string;
  name: string;
  address: string | null;
  city: string | null;
}

export interface WarehousePlanDto {
  id: number;
  code: string;
  title: string;
  kind: PlanKind;
  scale: string | null;
  date: string | null;
  fileName: string | null;
  sgcDocumentId: number | null;
}

export interface ZoneDocumentDto {
  id: number;
  code: string;
  title: string;
  href: string;
}

export interface WarehouseZoneDto {
  id: number;
  number: number;
  name: string;
  category: ZoneCategory;
  color: string;
  polygon: Point[];
  area: number;
  height: number;
  temperature: string | null;
  conditions: string | null;
  responsibleArea: string | null;
  notes: string | null;
  approximate: boolean;
  documents: ZoneDocumentDto[];
}

export interface WarehouseRackDto {
  id: number;
  code: string;
  name: string;
  category: ZoneCategory;
  color: string;
  x: number;
  z: number;
  width: number;
  depth: number;
  height: number;
  rotation: number;
  levels: number;
  notes: string | null;
  approximate: boolean;
}

export interface WarehouseRouteDto {
  id: number;
  type: RouteType;
  name: string;
  color: string;
  points: Point[];
  length: number;
  description: string | null;
  approximate: boolean;
}

export interface WarehouseDetail extends WarehouseSummary {
  scale: string | null;
  wallHeight: number;
  outline: Point[];
  notes: string | null;
  plans: WarehousePlanDto[];
  zones: WarehouseZoneDto[];
  racks: WarehouseRackDto[];
  routes: WarehouseRouteDto[];
  /** Rows dropped because their stored geometry is not valid (shown as a warning, never a crash). */
  invalidRows: number;
}

const HEX_COLOR = /^#[0-9a-f]{6}$/i;

export function safeColor(color: string | null | undefined, fallback: string): string {
  const c = (color ?? '').trim();
  return HEX_COLOR.test(c) ? c.toUpperCase() : fallback;
}

function num(v: unknown, fallback = 0): number {
  const n = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(n) ? n : fallback;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

export interface ZoneRow {
  id_zone: number;
  zone_number: number;
  name: string;
  category: string;
  color: string | null;
  polygon: string;
  height_m: number;
  temperature: string | null;
  conditions: string | null;
  responsible_area: string | null;
  notes: string | null;
  is_approximate: boolean;
}

export function mapZone(row: ZoneRow, documents: ZoneDocumentDto[] = []): WarehouseZoneDto | null {
  const polygon = parsePolygon(row.polygon);
  if (!polygon || !isZoneCategory(row.category)) return null;
  return {
    id: row.id_zone,
    number: row.zone_number,
    name: row.name,
    category: row.category,
    color: safeColor(row.color, ZONE_CATEGORY_COLOR[row.category]),
    polygon,
    area: round2(polygonArea(polygon)),
    height: Math.max(0, num(row.height_m)),
    temperature: row.temperature,
    conditions: row.conditions,
    responsibleArea: row.responsible_area,
    notes: row.notes,
    approximate: row.is_approximate,
    documents,
  };
}

export interface RackRow {
  id_rack: number;
  code: string;
  name: string;
  category: string;
  color: string | null;
  x_m: number;
  z_m: number;
  width_m: number;
  depth_m: number;
  height_m: number;
  rotation_deg: number;
  levels: number;
  notes: string | null;
  is_approximate: boolean;
}

export function mapRack(row: RackRow): WarehouseRackDto | null {
  if (!isZoneCategory(row.category)) return null;
  const width = num(row.width_m);
  const depth = num(row.depth_m);
  const height = num(row.height_m);
  if (width <= 0 || depth <= 0 || height <= 0) return null;
  return {
    id: row.id_rack,
    code: row.code,
    name: row.name,
    category: row.category,
    color: safeColor(row.color, ZONE_CATEGORY_COLOR[row.category]),
    x: num(row.x_m),
    z: num(row.z_m),
    width,
    depth,
    height,
    rotation: num(row.rotation_deg),
    levels: Math.max(1, Math.round(num(row.levels, 1))),
    notes: row.notes,
    approximate: row.is_approximate,
  };
}

export interface RouteRow {
  id_route: number;
  route_type: string;
  name: string;
  color: string | null;
  points: string;
  description: string | null;
  is_approximate: boolean;
}

export function mapRoute(row: RouteRow): WarehouseRouteDto | null {
  const points = parsePolyline(row.points);
  if (!points || !isRouteType(row.route_type)) return null;
  return {
    id: row.id_route,
    type: row.route_type,
    name: row.name,
    color: safeColor(row.color, '#888888'),
    points,
    length: round2(polylineLength(points)),
    description: row.description,
    approximate: row.is_approximate,
  };
}

export interface PlanRow {
  id_plan: number;
  code: string;
  title: string;
  kind: string;
  plan_scale: string | null;
  plan_date: Date | null;
  file_name: string | null;
  id_sgc_document: number | null;
}

export function mapPlan(row: PlanRow): WarehousePlanDto {
  return {
    id: row.id_plan,
    code: row.code,
    title: row.title,
    kind: isPlanKind(row.kind) ? row.kind : 'other',
    scale: row.plan_scale,
    date: row.plan_date ? row.plan_date.toISOString().slice(0, 10) : null,
    fileName: row.file_name,
    sgcDocumentId: row.id_sgc_document,
  };
}
