/**
 * Project administration permissions (2026-12-17): the catalog scripts, the app list and the MCP codes
 * stay the same, the access kinds are right (the apply step is the only write) and the scripts follow the
 * SQL rule of 2026-11-25.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { PROJECT_ADMIN_PERMISSIONS, permissionRequiresAgentCode } from './constants';

const read = (rel: string) => readFileSync(new URL(rel, import.meta.url), 'utf8');
const test = read('../../prisma/manual/2026-12-17-project-admin-permissions-TEST.sql');
const prod = read('../../prisma/manual/2026-12-17-project-admin-permissions-PROD.sql');
const rollback = read('../../prisma/manual/2026-12-17-project-admin-permissions-rollback.sql');

const rows = (sql: string) => [...sql.matchAll(/^\s*\(N'([a-z_]+)',.*N'(consulta|escritura)'\),?\s*$/gm)].map((m) => [m[1], m[2]]);

describe('project administration permissions', () => {
  it('the scripts seed exactly the three codes with their access kind', () => {
    expect(rows(test)).toEqual([
      ['proyecto_actualizar', 'consulta'],
      ['proyecto_miembros', 'consulta'],
      ['proyecto_aplicar_cambios', 'escritura'],
    ]);
    expect(rows(prod)).toEqual(rows(test));
    expect(rows(test).map((r) => r[0])).toEqual([...PROJECT_ADMIN_PERMISSIONS]);
  });

  it('the MCP knows the same codes', () => {
    const auth = read('../../mcp/src/auth.ts');
    for (const code of PROJECT_ADMIN_PERMISSIONS) expect(auth).toContain(`'${code}'`);
  });

  it('every code requires an agent code', () => {
    for (const code of PROJECT_ADMIN_PERMISSIONS) expect(permissionRequiresAgentCode(code)).toBe(true);
  });

  it('SQL rule: one batch, XACT_ABORT, LOCK_TIMEOUT, validation with ROLLBACK + THROW, COMMIT, database guard', () => {
    for (const sql of [test, prod, rollback]) {
      expect(sql).toContain('SET XACT_ABORT ON;');
      expect(sql).toContain('SET LOCK_TIMEOUT 5000;');
      expect(sql).toMatch(/ROLLBACK TRANSACTION;\s*THROW/);
      expect(sql).toContain('COMMIT TRANSACTION;');
      expect(sql).not.toMatch(/^\s*GO\s*$/m);
      expect(sql).toMatch(/IF DB_NAME\(\)/);
    }
    expect(test).toContain("N'KRONOSDB_PRUEBAS'");
    expect(prod).toMatch(/IF DB_NAME\(\) <> N'KRONOSDB'/);
  });
});
