import { describe, expect, it } from 'vitest';
import {
  boundsOf,
  cumulativeLengths,
  distanceToPolygon,
  panViewBox,
  parsePolygon,
  parsePolyline,
  pointAlong,
  pointInPolygon,
  polygonArea,
  polygonCentroid,
  polylineLength,
  routeStops,
  svgPoints,
  viewBoxFor,
  WALK_START,
  walkStep,
  type WalkCursor,
  zoomViewBox,
  type Point,
} from '../geometry';

const square: Point[] = [
  [0, 0],
  [10, 0],
  [10, 10],
  [0, 10],
];

describe('virtual warehouse geometry — parsers', () => {
  it('parses polygons from JSON text or arrays and rejects bad input', () => {
    expect(parsePolygon('[[0,0],[4,0],[4,3]]')).toEqual([
      [0, 0],
      [4, 0],
      [4, 3],
    ]);
    expect(parsePolygon(square)).toEqual(square);
    expect(parsePolygon('not json')).toBeNull();
    expect(parsePolygon('[[0,0],[1,1]]')).toBeNull(); // fewer than 3 points
    expect(parsePolygon('[[0,0],[1,1],[2,2]]')).toBeNull(); // zero area
    expect(parsePolygon('[[0,0],[1,"a"],[2,2]]')).toBeNull();
    expect(parsePolygon('[[0,0],[1e9,0],[0,1]]')).toBeNull(); // beyond the size limit
    expect(parsePolygon('{"x":1}')).toBeNull();
    expect(parsePolygon(Array.from({ length: 201 }, (_, i) => [i, i % 2]))).toBeNull();
  });

  it('parses polylines with at least two points and a positive length', () => {
    expect(parsePolyline('[[0,0],[3,4]]')).toEqual([
      [0, 0],
      [3, 4],
    ]);
    expect(parsePolyline('[[1,1],[1,1]]')).toBeNull();
    expect(parsePolyline('[[1,1]]')).toBeNull();
    expect(parsePolyline(null)).toBeNull();
  });
});

describe('virtual warehouse geometry — measures', () => {
  it('computes area, centroid and bounds', () => {
    expect(polygonArea(square)).toBe(100);
    expect(polygonArea([...square].reverse())).toBe(100);
    expect(polygonCentroid(square)).toEqual([5, 5]);
    expect(polygonCentroid([[0, 0], [2, 0], [4, 0]])).toEqual([2, 0]); // degenerate -> vertex average
    expect(boundsOf([[1, 2], [-3, 5], [4, -1]])).toEqual({ minX: -3, minZ: -1, maxX: 4, maxZ: 5 });
    expect(boundsOf([])).toEqual({ minX: 0, minZ: 0, maxX: 0, maxZ: 0 });
  });

  it('tests points against polygons', () => {
    expect(pointInPolygon([5, 5], square)).toBe(true);
    expect(pointInPolygon([15, 5], square)).toBe(false);
    expect(distanceToPolygon([5, 5], square)).toBe(0);
    expect(distanceToPolygon([13, 14], square)).toBe(5);
    expect(distanceToPolygon([10.5, 5], square)).toBeCloseTo(0.5);
  });

  it('measures polylines and walks along them', () => {
    const line: Point[] = [[0, 0], [10, 0], [10, 5]];
    expect(cumulativeLengths(line)).toEqual([0, 10, 15]);
    expect(polylineLength(line)).toBe(15);
    expect(pointAlong(line, 4)).toMatchObject({ point: [4, 0], heading: 0, segment: 0 });
    const turn = pointAlong(line, 12);
    expect(turn.point[0]).toBeCloseTo(10);
    expect(turn.point[1]).toBeCloseTo(2);
    expect(turn.heading).toBeCloseTo(Math.PI / 2);
    expect(pointAlong(line, -3).point).toEqual([0, 0]);
    expect(pointAlong(line, 99).point).toEqual([10, 5]);
    expect(pointAlong(line, Number.NaN).point).toEqual([0, 0]);
    // A repeated vertex does not break the heading.
    expect(pointAlong([[0, 0], [0, 0], [0, 4]], 1).heading).toBeCloseTo(Math.PI / 2);
  });
});

describe('virtual warehouse geometry — route stops and walkthrough timeline', () => {
  const zones = [
    { id: 'a', polygon: [[2, -1], [4, -1], [4, 1], [2, 1]] as Point[] },
    { id: 'b', polygon: [[8, -1], [9, -1], [9, 1], [8, 1]] as Point[] },
    { id: 'far', polygon: [[0, 20], [5, 20], [5, 25], [0, 25]] as Point[] },
    { id: 'near', polygon: [[6, 0.5], [7, 0.5], [7, 3], [6, 3]] as Point[] },
  ];

  it('lists the zones the route reaches, in order and once each', () => {
    const stops = routeStops([[0, 0], [10, 0], [0, 0]] as Point[], zones, { tolerance: 0.75, step: 0.25 });
    expect(stops.map((s) => s.zoneId)).toEqual(['a', 'near', 'b']);
    expect(stops[0].distance).toBeCloseTo(1.25, 1);
    expect(routeStops([[0, 0], [10, 0]] as Point[], zones, { tolerance: 0 }).map((s) => s.zoneId)).toEqual(['a', 'b']);
  });

  it('walks, pauses at each stop (real seconds) and finishes', () => {
    // 10 m at 1 m/s with stops at 2 m and 6 m and 3 s pauses -> 16 s in total.
    const run = (seconds: number, dt = 0.5, speed = 1) => {
      let c: WalkCursor = WALK_START;
      for (let t = 0; t < seconds - 1e-9; t += dt) c = walkStep(c, dt, 10, [2, 6], speed, 3);
      return c;
    };
    expect(run(1)).toMatchObject({ distance: 1, stopIndex: null, done: false });
    expect(run(2.5)).toMatchObject({ distance: 2, stopIndex: 0, done: false });
    expect(run(6)).toMatchObject({ distance: 3, stopIndex: null, done: false });
    expect(run(10)).toMatchObject({ distance: 6, stopIndex: 1, done: false });
    expect(run(14)).toMatchObject({ distance: 8, stopIndex: null, done: false });
    expect(run(16)).toMatchObject({ distance: 10, stopIndex: null, done: true });
    // One big step crosses stops and pauses the same way.
    expect(walkStep(WALK_START, 16, 10, [2, 6], 1, 3)).toMatchObject({ distance: 10, done: true });
    expect(walkStep(WALK_START, 3, 10, [2, 6], 1, 3)).toMatchObject({ distance: 2, stopIndex: 0, pauseLeft: 2 });
    // Faster walking, same pause length: at 4 m/s the first stop is reached at 0.5 s and held 3 s.
    expect(run(3, 0.5, 4)).toMatchObject({ distance: 2, stopIndex: 0 });
    // A stop at the start pauses immediately; no speed means no movement; done stays done.
    expect(walkStep(WALK_START, 1, 10, [0], 1, 3)).toMatchObject({ distance: 0, stopIndex: 0, pauseLeft: 2 });
    expect(walkStep(WALK_START, 5, 10, [], 0, 3)).toMatchObject({ distance: 0, done: false });
    const done = { ...WALK_START, distance: 10, done: true };
    expect(walkStep(done, 5, 10, [], 1, 3)).toBe(done);
    expect(walkStep(WALK_START, -1, 10, [], 1, 3).distance).toBe(0);
  });
});

describe('virtual warehouse geometry — 2D view box', () => {
  it('fits, zooms around an anchor within limits and pans', () => {
    const vb = viewBoxFor({ minX: 0, minZ: 0, maxX: 80, maxZ: 60 }, 2);
    expect(vb).toEqual({ x: -2, y: -2, w: 84, h: 64 });
    const z = zoomViewBox(vb, 2, [40, 30], 4, 168);
    expect(z.w).toBe(42);
    expect(z.h).toBe(32);
    // The anchor keeps its place on screen.
    expect((40 - z.x) / z.w).toBeCloseTo((40 - vb.x) / vb.w);
    expect(zoomViewBox(vb, 1000, [0, 0], 4, 168).w).toBe(4);
    expect(zoomViewBox(vb, 0.001, [0, 0], 4, 168).w).toBe(168);
    expect(panViewBox(vb, 3, -1)).toEqual({ x: -5, y: -1, w: 84, h: 64 });
    expect(svgPoints([[1.234, 5], [2, 3.456]])).toBe('1.23,5 2,3.46');
  });
});
