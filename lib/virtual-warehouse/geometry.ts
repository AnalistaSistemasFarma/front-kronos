/**
 * Virtual warehouses — PURE geometry and route utilities (no database, no DOM, no three.js).
 *
 * Plan coordinates are meters on the floor: x grows to the right of the plan, z grows down the plan
 * (the 3D view uses the same x/z, with y up). Polygons and polylines are stored as JSON arrays of
 * [x, z] pairs; everything that reads them from the database goes through the parsers here.
 */
import { WAREHOUSE_LIMITS } from './constants';

export type Point = [number, number];

export interface Bounds {
  minX: number;
  minZ: number;
  maxX: number;
  maxZ: number;
}

function isFiniteCoord(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v) && Math.abs(v) <= WAREHOUSE_LIMITS.maxSize;
}

function parsePoints(raw: unknown, min: number, max: number): Point[] | null {
  let value = raw;
  if (typeof value === 'string') {
    try {
      value = JSON.parse(value);
    } catch {
      return null;
    }
  }
  if (!Array.isArray(value) || value.length < min || value.length > max) return null;
  const out: Point[] = [];
  for (const p of value) {
    if (!Array.isArray(p) || p.length !== 2 || !isFiniteCoord(p[0]) || !isFiniteCoord(p[1])) return null;
    out.push([p[0], p[1]]);
  }
  return out;
}

/** Polygon (3..200 points, not closed: the last point does not repeat the first). null if invalid. */
export function parsePolygon(raw: unknown): Point[] | null {
  const pts = parsePoints(raw, 3, WAREHOUSE_LIMITS.maxPolygonPoints);
  if (!pts) return null;
  return polygonArea(pts) > 1e-6 ? pts : null;
}

/** Polyline (2..500 points) with a positive length. null if invalid. */
export function parsePolyline(raw: unknown): Point[] | null {
  const pts = parsePoints(raw, 2, WAREHOUSE_LIMITS.maxRoutePoints);
  if (!pts) return null;
  return polylineLength(pts) > 1e-6 ? pts : null;
}

export function polygonArea(poly: readonly Point[]): number {
  let s = 0;
  for (let i = 0; i < poly.length; i++) {
    const [x1, z1] = poly[i];
    const [x2, z2] = poly[(i + 1) % poly.length];
    s += x1 * z2 - x2 * z1;
  }
  return Math.abs(s) / 2;
}

/** Area centroid (falls back to the vertex average for degenerate polygons). */
export function polygonCentroid(poly: readonly Point[]): Point {
  let a = 0;
  let cx = 0;
  let cz = 0;
  for (let i = 0; i < poly.length; i++) {
    const [x1, z1] = poly[i];
    const [x2, z2] = poly[(i + 1) % poly.length];
    const f = x1 * z2 - x2 * z1;
    a += f;
    cx += (x1 + x2) * f;
    cz += (z1 + z2) * f;
  }
  if (Math.abs(a) < 1e-9) {
    const n = poly.length || 1;
    return [poly.reduce((s, p) => s + p[0], 0) / n, poly.reduce((s, p) => s + p[1], 0) / n];
  }
  return [cx / (3 * a), cz / (3 * a)];
}

export function boundsOf(points: readonly Point[]): Bounds {
  if (points.length === 0) return { minX: 0, minZ: 0, maxX: 0, maxZ: 0 };
  let minX = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxZ = -Infinity;
  for (const [x, z] of points) {
    if (x < minX) minX = x;
    if (z < minZ) minZ = z;
    if (x > maxX) maxX = x;
    if (z > maxZ) maxZ = z;
  }
  return { minX, minZ, maxX, maxZ };
}

/** Ray casting; points on the edge count as inside thanks to the distance check in `distanceToPolygon`. */
export function pointInPolygon(p: Point, poly: readonly Point[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, zi] = poly[i];
    const [xj, zj] = poly[j];
    if (zi > p[1] !== zj > p[1] && p[0] < ((xj - xi) * (p[1] - zi)) / (zj - zi) + xi) inside = !inside;
  }
  return inside;
}

export function distanceToSegment(p: Point, a: Point, b: Point): number {
  const dx = b[0] - a[0];
  const dz = b[1] - a[1];
  const len2 = dx * dx + dz * dz;
  const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dz) / len2));
  return Math.hypot(p[0] - (a[0] + t * dx), p[1] - (a[1] + t * dz));
}

/** 0 inside the polygon; otherwise the distance to its nearest edge. */
export function distanceToPolygon(p: Point, poly: readonly Point[]): number {
  if (pointInPolygon(p, poly)) return 0;
  let best = Infinity;
  for (let i = 0; i < poly.length; i++) best = Math.min(best, distanceToSegment(p, poly[i], poly[(i + 1) % poly.length]));
  return best;
}

/** Cumulative distance at each vertex (first = 0, last = total length). */
export function cumulativeLengths(line: readonly Point[]): number[] {
  const out = [0];
  for (let i = 1; i < line.length; i++) out.push(out[i - 1] + Math.hypot(line[i][0] - line[i - 1][0], line[i][1] - line[i - 1][1]));
  return out;
}

export function polylineLength(line: readonly Point[]): number {
  const c = cumulativeLengths(line);
  return c[c.length - 1];
}

export interface PointAlong {
  point: Point;
  /** Direction of travel in the floor plane: angle of (dx, dz) in radians, atan2(dz, dx). */
  heading: number;
  segment: number;
}

/** Point at `distance` meters from the start (clamped to the line) and the travel direction there. */
export function pointAlong(line: readonly Point[], distance: number, cumulative = cumulativeLengths(line)): PointAlong {
  const total = cumulative[cumulative.length - 1];
  const d = Math.max(0, Math.min(total, Number.isFinite(distance) ? distance : 0));
  let i = 1;
  while (i < line.length - 1 && cumulative[i] < d) i++;
  // Skip zero-length segments so the heading stays defined.
  while (i < line.length - 1 && cumulative[i] - cumulative[i - 1] === 0) i++;
  const a = line[i - 1];
  const b = line[i];
  const seg = cumulative[i] - cumulative[i - 1];
  const t = seg === 0 ? 0 : (d - cumulative[i - 1]) / seg;
  return { point: [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t], heading: Math.atan2(b[1] - a[1], b[0] - a[0]), segment: i - 1 };
}

export interface RouteStop<Id> {
  zoneId: Id;
  /** Meters from the start of the route where the route first reaches the zone. */
  distance: number;
}

/**
 * Zones the route goes through, in the order it reaches them (each zone once). A zone counts when a
 * sampled point of the route is inside it or within `tolerance` meters of it. Floor sampling every
 * `step` meters is enough for zones of a warehouse (the smallest ones are over 2 m wide).
 */
export function routeStops<Id>(
  line: readonly Point[],
  zones: readonly { id: Id; polygon: readonly Point[] }[],
  opts: { tolerance?: number; step?: number } = {}
): RouteStop<Id>[] {
  const tolerance = opts.tolerance ?? 0.75;
  const step = Math.max(0.05, opts.step ?? 0.5);
  const cumulative = cumulativeLengths(line);
  const total = cumulative[cumulative.length - 1];
  const found = new Map<Id, number>();
  for (let d = 0; ; d = Math.min(total, d + step)) {
    const { point } = pointAlong(line, d, cumulative);
    for (const z of zones) {
      if (!found.has(z.id) && distanceToPolygon(point, z.polygon) <= tolerance) found.set(z.id, d);
    }
    if (d >= total) break;
  }
  return [...found.entries()].map(([zoneId, distance]) => ({ zoneId, distance })).sort((a, b) => a.distance - b.distance);
}

export interface WalkCursor {
  /** Meters walked along the route. */
  distance: number;
  /** Index in `stops` of the next stop to reach. */
  nextStop: number;
  /** Seconds left in the current pause. */
  pauseLeft: number;
  /** Index in `stops` of the stop the walker is paused at, or null while walking. */
  stopIndex: number | null;
  done: boolean;
}

export const WALK_START: WalkCursor = { distance: 0, nextStop: 0, pauseLeft: 0, stopIndex: null, done: false };

/**
 * Walkthrough step: walk `dt` seconds at `speed` m/s and pause `pause` seconds (real time, so the
 * zone card stays readable at any speed) at each stop. `stops` are distances in ascending order.
 * Pure: the 3D view keeps the cursor and calls this once per frame; play/pause just stops calling it.
 */
export function walkStep(c: WalkCursor, dt: number, total: number, stops: readonly number[], speed: number, pause: number): WalkCursor {
  if (c.done) return c;
  const next = { ...c };
  let t = Math.max(0, dt);
  for (let guard = 0; guard < stops.length + 2; guard++) {
    if (next.pauseLeft > 0) {
      const used = Math.min(t, next.pauseLeft);
      next.pauseLeft -= used;
      t -= used;
      if (next.pauseLeft > 0) return next;
      next.stopIndex = null;
    }
    if (speed <= 0 || t <= 0) return next;
    const target = next.nextStop < stops.length ? Math.max(next.distance, Math.min(total, stops[next.nextStop])) : total;
    const need = (target - next.distance) / speed;
    if (t < need) {
      next.distance += t * speed;
      return next;
    }
    next.distance = target;
    t -= need;
    if (next.nextStop < stops.length) {
      next.stopIndex = next.nextStop;
      next.nextStop += 1;
      next.pauseLeft = pause;
    } else {
      next.done = true;
      return next;
    }
  }
  return next;
}

export interface ViewBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Bounds plus a margin, as an SVG view box (meters). */
export function viewBoxFor(b: Bounds, margin = 2): ViewBox {
  return { x: b.minX - margin, y: b.minZ - margin, w: b.maxX - b.minX + 2 * margin, h: b.maxZ - b.minZ + 2 * margin };
}

/**
 * Zoom a view box around an anchor (in view-box coordinates). factor > 1 zooms in. The width stays
 * between `minW` and `maxW` so the plan never disappears nor turns into a single pixel.
 */
export function zoomViewBox(vb: ViewBox, factor: number, anchor: Point, minW: number, maxW: number): ViewBox {
  const w = Math.max(minW, Math.min(maxW, vb.w / factor));
  const k = w / vb.w;
  const h = vb.h * k;
  return { x: anchor[0] - (anchor[0] - vb.x) * k, y: anchor[1] - (anchor[1] - vb.y) * k, w, h };
}

export function panViewBox(vb: ViewBox, dx: number, dy: number): ViewBox {
  return { ...vb, x: vb.x - dx, y: vb.y - dy };
}

/** SVG `points` attribute. */
export function svgPoints(points: readonly Point[]): string {
  return points.map(([x, z]) => `${round2(x)},${round2(z)}`).join(' ');
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}
