import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

/*
 * Project priority SQL (2026-12-11): the TEST, PROD and rollback scripts follow the SQL rule of
 * 2026-11-25 (one batch, XACT_ABORT, LOCK_TIMEOUT 5000, validation with ROLLBACK + THROW, then
 * COMMIT, never an open transaction) and repeat the migration DDL verbatim.
 */
const root = path.resolve(__dirname, '../../..');
const read = (p: string) => readFileSync(path.join(root, p), 'utf8');
const stripComments = (sql: string) => sql.replace(/\/\*[\s\S]*?\*\//g, '').replace(/--.*$/gm, '');

function ddlBlock(sql: string): string {
  const start = sql.indexOf('/* DDL-BLOCK-START */');
  const end = sql.indexOf('/* DDL-BLOCK-END */');
  expect(start).toBeGreaterThanOrEqual(0);
  expect(end).toBeGreaterThan(start);
  return sql.slice(start, end);
}

describe('project priority SQL scripts', () => {
  const migration = read('prisma/migrations/20261211150000_project_priority/migration.sql');
  const test = read('prisma/manual/2026-12-11-project-priority-TEST.sql');
  const prod = read('prisma/manual/2026-12-11-project-priority-PROD.sql');
  const rollback = read('prisma/manual/2026-12-11-project-priority-rollback.sql');
  const schema = read('prisma/schema.prisma');

  it('TEST and PROD repeat the migration DDL block verbatim', () => {
    expect(ddlBlock(test)).toBe(ddlBlock(migration));
    expect(ddlBlock(prod)).toBe(ddlBlock(migration));
  });

  it('the DDL is additive and idempotent: a nullable column and a CHECK with the four values', () => {
    const ddl = ddlBlock(migration);
    expect(ddl).toMatch(/IF COL_LENGTH\(N'dbo\.chat_project', N'priority'\) IS NULL\s+ALTER TABLE dbo\.chat_project ADD priority NVARCHAR\(10\) NULL;/);
    expect(ddl).toMatch(/IF OBJECT_ID\(N'dbo\.chat_project_priority_ck', N'C'\) IS NULL/);
    expect(ddl).toContain("CHECK (priority IS NULL OR priority IN (N''critical'', N''high'', N''medium'', N''low''))");
    expect(stripComments(ddl)).not.toMatch(/\b(DROP|DELETE|UPDATE|TRUNCATE)\b/i);
    expect(stripComments(ddl)).not.toMatch(/NOT NULL/i);
  });

  it('Prisma knows the column with the same type', () => {
    expect(schema).toMatch(/\n\s+priority\s+String\?\s+@db\.NVarChar\(10\)/);
  });

  it('follow the SQL rule: one batch, XACT_ABORT, LOCK_TIMEOUT 5000, validation with ROLLBACK + THROW, then COMMIT', () => {
    for (const sql of [test, prod, rollback]) {
      const code = stripComments(sql);
      expect(code).toMatch(/SET XACT_ABORT ON;/);
      expect(code).toMatch(/SET LOCK_TIMEOUT 5000;/);
      // One batch: no GO separator.
      expect(code).not.toMatch(/^\s*GO\s*$/im);
      // Exactly one transaction, closed on both paths.
      expect(code.match(/BEGIN TRANSACTION/g)).toHaveLength(1);
      expect(code.match(/COMMIT TRANSACTION/g)).toHaveLength(1);
      expect(code).toMatch(/BEGIN\s+ROLLBACK TRANSACTION;\s+THROW \d+, N'Validation failed/);
      // The validation comes before the COMMIT, and the COMMIT is the last transaction statement.
      expect(code.indexOf('ROLLBACK TRANSACTION')).toBeLessThan(code.indexOf('COMMIT TRANSACTION'));
      expect(code.lastIndexOf('COMMIT TRANSACTION')).toBeGreaterThan(code.lastIndexOf('BEGIN TRANSACTION'));
      // The guards run before the transaction opens (a THROW there never leaves one open).
      expect(code.indexOf('THROW')).toBeLessThan(code.indexOf('BEGIN TRANSACTION'));
      expect(code).toMatch(/@@TRANCOUNT AS open_transactions/);
      // Counts must match: the rows of chat_project do not change.
      expect(code).toMatch(/@rows_after <> @rows_before/);
    }
  });

  it('each script runs only on its database', () => {
    expect(test).toMatch(/IF DB_NAME\(\) NOT IN \(N'KRONOSDB_PRUEBAS', N'kronos_ci'\)/);
    expect(stripComments(test)).not.toMatch(/N'KRONOSDB'\)/);
    expect(prod).toMatch(/IF DB_NAME\(\) <> N'KRONOSDB'/);
    expect(rollback).toMatch(/IF DB_NAME\(\) NOT IN \(N'KRONOSDB_PRUEBAS', N'kronos_ci', N'KRONOSDB'\)/);
  });

  it('the validation checks the column, the CHECK and the values', () => {
    for (const sql of [test, prod]) {
      expect(sql).toMatch(/name = N'priority' AND is_nullable = 1/);
      expect(sql).toMatch(/name = N'chat_project_priority_ck' AND is_disabled = 0 AND is_not_trusted = 0/);
      expect(sql).toMatch(/@columns <> 1 OR @checks <> 1 OR @invalid <> 0/);
    }
  });

  it('the rollback drops the constraint before the column and checks nothing is left', () => {
    const code = stripComments(rollback);
    expect(code.indexOf('DROP CONSTRAINT chat_project_priority_ck')).toBeLessThan(code.indexOf('DROP COLUMN priority'));
    expect(code).toMatch(/@left <> 0/);
  });

  it('no application user, no dangerous options', () => {
    for (const sql of [test, prod, rollback]) {
      expect(sql).not.toMatch(/AdminSAPSEND/i);
      expect(stripComments(sql)).not.toMatch(/WITH NOCHECK|EXECUTE AS|xp_cmdshell/i);
    }
  });
});
