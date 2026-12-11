import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { WAREHOUSE_PROCESS_NAME, WAREHOUSE_SUBPROCESS_NAME, WAREHOUSE_SUBPROCESS_URL, isRouteType, isZoneCategory } from '../constants';
import { boundsOf, distanceToPolygon, parsePolygon, parsePolyline, polygonCentroid, routeStops, type Point } from '../geometry';

// Virtual warehouses (2026-12-11): SQL rule of 2026-11-25 and the Tocancipá seed geometry.
const root = join(__dirname, '..', '..', '..', 'prisma');
// eslint-disable-next-line security/detect-non-literal-fs-filename -- fixed repository paths.
const read = (...p: string[]) => readFileSync(join(root, ...p), 'utf8');
const block = (s: string) => s.slice(s.indexOf('/* DDL-BLOCK-START */'), s.indexOf('/* DDL-BLOCK-END */'));
const migration = read('migrations', '20261211190000_virtual_warehouses', 'migration.sql');
const manual = (name: string) => read('manual', `2026-12-11-virtual-warehouses-${name}.sql`);
const TABLES = ['warehouse', 'warehouse_plan', 'warehouse_zone', 'warehouse_zone_document', 'warehouse_rack', 'warehouse_route'];
const SCRIPTS = ['TEST', 'PROD', 'rollback', 'seed-TEST', 'seed-PROD', 'seed-rollback'];

describe('virtual warehouses — SQL scripts', () => {
  it('the migration only creates the six new tables, idempotent, without touching existing objects', () => {
    const b = block(migration);
    for (const t of TABLES) expect(b).toContain(`IF OBJECT_ID(N'dbo.${t}', N'U') IS NULL`);
    expect([...b.matchAll(/CREATE TABLE \[dbo\]\.\[(\w+)\]/g)].map((m) => m[1])).toEqual(TABLES);
    expect(b.replace(/ON (DELETE|UPDATE) (NO ACTION|CASCADE)/g, '')).not.toMatch(/\b(DROP|DELETE|UPDATE|TRUNCATE|ALTER)\b/i);
    expect(b).toContain('ISJSON([polygon]) = 1');
    expect(b).toContain('ISJSON([points]) = 1');
  });

  it('TEST and PROD repeat the DDL block verbatim, each with its database guard', () => {
    expect(block(manual('TEST'))).toBe(block(migration));
    expect(block(manual('PROD'))).toBe(block(migration));
    expect(manual('TEST')).toMatch(/DB_NAME\(\) NOT IN \(N'KRONOSDB_PRUEBAS', N'kronos_ci'\)/);
    expect(manual('PROD')).toMatch(/DB_NAME\(\) NOT IN \(N'KRONOSDB'\)/);
    expect(manual('seed-TEST')).toMatch(/DB_NAME\(\) NOT IN \(N'KRONOSDB_PRUEBAS', N'kronos_ci'\)/);
    expect(manual('seed-PROD')).toMatch(/DB_NAME\(\) NOT IN \(N'KRONOSDB'\)/);
  });

  it.each(SCRIPTS)('%s follows the SQL rule: one batch, XACT_ABORT, LOCK_TIMEOUT 5000, validation, COMMIT or ROLLBACK + THROW', (name) => {
    const s = manual(name);
    expect(s).not.toMatch(/^\s*GO\s*$/im);
    expect(s).toContain('SET XACT_ABORT ON;');
    expect(s).toContain('SET LOCK_TIMEOUT 5000;');
    expect(s.match(/BEGIN TRANSACTION;/g)).toHaveLength(1);
    expect(s.match(/COMMIT TRANSACTION;/g)).toHaveLength(1);
    expect(s).toMatch(/ROLLBACK TRANSACTION;\s*THROW \d+/);
    // The guard runs BEFORE the transaction opens.
    expect(s.indexOf('DB_NAME()')).toBeLessThan(s.indexOf('BEGIN TRANSACTION;'));
    expect(s).toContain('@@TRANCOUNT AS open_transactions');
  });

  it('the seed creates the subprocess of the constants and grants it only to Nicolás in UNIDOSSIS', () => {
    for (const env of ['TEST', 'PROD']) {
      const s = manual(`seed-${env}`);
      expect(s).toContain(`DECLARE @url NVARCHAR(200) = N'${WAREHOUSE_SUBPROCESS_URL}';`);
      expect(s).toContain(`VALUES (N'${WAREHOUSE_SUBPROCESS_NAME}', @process, @url)`);
      expect(s).toContain(`process = N'${WAREHOUSE_PROCESS_NAME}'`);
      expect(s.match(/INSERT INTO dbo\.subprocess_user_company/g)).toHaveLength(1);
      expect(s).toContain('VALUES (@sub, @nicoCompanyUser)');
      expect(s).toContain("LTRIM(RTRIM(company)) = N'UNIDOSSIS'");
      expect(s).not.toMatch(/\b(DROP|TRUNCATE|UPDATE)\b/i);
    }
    const strip = (s: string) => s.replace(/\/\*[\s\S]*?\*\//, '').replace(/IF DB_NAME\(\) NOT IN \([^)]*\)/, '').replace(/virtual-warehouses-(TEST|PROD)\.sql/g, '');
    expect(strip(manual('seed-PROD'))).toBe(strip(manual('seed-TEST')));
  });

  it('the rollbacks only remove virtual warehouse objects', () => {
    const r = manual('rollback');
    expect([...r.matchAll(/DROP TABLE \[dbo\]\.\[(\w+)\]/g)].map((m) => m[1]).sort()).toEqual([...TABLES].sort());
    for (const s of [r, manual('seed-rollback')]) {
      for (const m of s.matchAll(/DELETE \w* ?FROM dbo\.(\w+)/g)) expect(['subprocess_user_company', 'subprocess', 'warehouse']).toContain(m[1]);
      expect(s).toContain(`N'${WAREHOUSE_SUBPROCESS_URL}'`);
    }
  });
});

// ---------------------------------------------------------------------------------------------
// Seed geometry: every JSON literal must be valid and sit inside the building.
// ---------------------------------------------------------------------------------------------
const seed = manual('seed-TEST');
const unq = (s: string) => s.replace(/''/g, "'");
const outline = parsePolygon(unq(/N'Tocancipá', N'1:90',\s*N'(\[\[[^']*\]\])'/.exec(seed)?.[1] ?? '')) as Point[];
const zones = [...seed.matchAll(/VALUES \(@wh, (\d+), N'((?:[^']|'')*)', N'(\w+)', N'(#[0-9A-F]{6})', N'(\[\[[^']*\]\])', ([\d.]+),/g)].map((m) => ({
  number: Number(m[1]),
  name: unq(m[2]),
  category: m[3],
  polygon: parsePolygon(m[5]),
  height: Number(m[6]),
}));
const routes = [...seed.matchAll(/VALUES \(@wh, N'(\w+)', N'((?:[^']|'')*)', N'(#[0-9A-F]{6})', N'(\[\[[^']*\]\])'/g)].map((m) => ({
  type: m[1],
  name: unq(m[2]),
  points: parsePolyline(m[4]),
}));
const racks = [...seed.matchAll(/VALUES \(@wh, N'(R-[\w]+)', N'(?:[^']|'')*', N'(\w+)', N'#[0-9A-F]{6}', ([-\d.]+), ([-\d.]+), ([\d.]+), ([\d.]+), ([\d.]+), (\d+),/g)].map((m) => ({
  code: m[1],
  category: m[2],
  x: Number(m[3]),
  z: Number(m[4]),
  width: Number(m[5]),
  depth: Number(m[6]),
  height: Number(m[7]),
  levels: Number(m[8]),
}));

describe('virtual warehouses — Tocancipá seed geometry', () => {
  it('has a building outline of about 87 m × 62 m', () => {
    expect(outline).not.toBeNull();
    const b = boundsOf(outline);
    expect(b.maxX - b.minX).toBeGreaterThan(85);
    expect(b.maxX - b.minX).toBeLessThan(90);
    expect(b.maxZ - b.minZ).toBeGreaterThan(60);
    expect(b.maxZ - b.minZ).toBeLessThan(65);
  });

  it('has the 17 zones of the legend, valid and inside the building', () => {
    expect(zones.map((z) => z.number)).toEqual(Array.from({ length: 17 }, (_, i) => i + 1));
    for (const z of zones) {
      expect(z.polygon, `zone ${z.number}`).not.toBeNull();
      expect(isZoneCategory(z.category), `zone ${z.number}`).toBe(true);
      expect(z.height).toBeGreaterThanOrEqual(0);
      expect(distanceToPolygon(polygonCentroid(z.polygon as Point[]), outline), `zone ${z.number}`).toBe(0);
    }
    expect(zones.find((z) => z.number === 12)?.category).toBe('cold_chain');
    expect(zones.find((z) => z.number === 9)?.category).toBe('controlled_high_cost');
  });

  it('has nine racks with positive sizes inside the building', () => {
    expect(racks).toHaveLength(9);
    for (const r of racks) {
      expect(isZoneCategory(r.category)).toBe(true);
      expect(r.width > 0 && r.depth > 0 && r.height > 0 && r.levels >= 1).toBe(true);
      expect(distanceToPolygon([r.x + r.width / 2, r.z + r.depth / 2], outline), r.code).toBe(0);
    }
  });

  it('has the ten routes of the plans; each one is valid, stays near the building and reaches zones', () => {
    expect(routes).toHaveLength(10);
    expect(new Set(routes.map((r) => r.type))).toEqual(new Set(['returns', 'receiving', 'conditioning_inbound', 'rejection', 'finished_goods', 'personnel']));
    const zonePolys = zones.map((z) => ({ id: z.number, polygon: z.polygon as Point[] }));
    for (const r of routes) {
      expect(isRouteType(r.type)).toBe(true);
      expect(r.points, r.name).not.toBeNull();
      // Personnel routes start on the street; nothing goes farther than 12 m from the building.
      for (const p of r.points as Point[]) expect(distanceToPolygon(p, outline), r.name).toBeLessThan(12);
      expect(routeStops(r.points as Point[], zonePolys).length, r.name).toBeGreaterThan(0);
    }
    // The rejection route from conditioning ends in the rejection area (zone 3).
    const rejection = routes.find((r) => r.name.startsWith('Rechazo: de acondicionamiento'));
    const stops = routeStops(rejection?.points as Point[], zonePolys).map((s) => s.zoneId);
    expect(stops[0]).toBe(14);
    expect(stops).toContain(3);
  });
});
