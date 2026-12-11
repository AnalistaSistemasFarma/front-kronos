import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const root = path.resolve(__dirname, '../../../..');
const read = (p: string) => readFileSync(path.join(root, p), 'utf8');

function ddlBlock(sql: string): string {
  const start = sql.indexOf('/* DDL-BLOCK-START */');
  const end = sql.indexOf('/* DDL-BLOCK-END */');
  expect(start).toBeGreaterThanOrEqual(0);
  expect(end).toBeGreaterThan(start);
  return sql.slice(start, end);
}

describe('account security SQL scripts', () => {
  const migration = read('prisma/migrations/20261210180000_account_security/migration.sql');
  const test = read('prisma/manual/2026-12-10-account-security-TEST.sql');
  const prod = read('prisma/manual/2026-12-10-account-security-PROD.sql');
  const rollback = read('prisma/manual/2026-12-10-account-security-rollback.sql');

  it('TEST and PROD repeat the migration DDL block verbatim', () => {
    expect(ddlBlock(test)).toBe(ddlBlock(migration));
    expect(ddlBlock(prod)).toBe(ddlBlock(migration));
  });

  it('follow the SQL rule: XACT_ABORT, LOCK_TIMEOUT 5000, validation with ROLLBACK + THROW, then COMMIT', () => {
    for (const sql of [test, prod, rollback]) {
      expect(sql).toMatch(/SET XACT_ABORT ON;/);
      expect(sql).toMatch(/SET LOCK_TIMEOUT 5000;/);
      // The validation rolls back and THROWs before reaching COMMIT.
      const rollbackAt = sql.indexOf('ROLLBACK TRANSACTION;');
      expect(rollbackAt).toBeGreaterThan(0);
      expect(sql.indexOf('THROW', rollbackAt)).toBeGreaterThan(rollbackAt);
      expect(sql.indexOf('COMMIT TRANSACTION;')).toBeGreaterThan(sql.indexOf('THROW', rollbackAt));
      expect(sql.match(/BEGIN TRANSACTION;/g)).toHaveLength(1);
      expect(sql.match(/COMMIT TRANSACTION;/g)).toHaveLength(1);
      expect(sql).not.toMatch(/^\s*GO\s*$/m);
    }
  });

  it('each script only runs on its database', () => {
    expect(prod).toMatch(/IF DB_NAME\(\) NOT IN \(N'KRONOSDB'\)/);
    expect(test).toMatch(/IF DB_NAME\(\) NOT IN \(N'KRONOSDB_PRUEBAS', N'kronos_ci'\)/);
    expect(rollback).toMatch(/account_security_rollback_accepts_loss/);
  });

  it('never locks anyone nor forces a password change when it runs', () => {
    for (const sql of [migration, test, prod]) {
      expect(sql).not.toMatch(/INSERT INTO \[dbo\]\.\[(login_lockout|login_failure|user_credential_state)\]/);
    }
  });
});
