import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

/** It reads the text of the script. It does not prove what a database does with it. */
const file = readFileSync(path.join(__dirname, '../../../prisma/manual/2026-12-31-agent-org-chart-rollback.sql'), 'utf8');
const code = file.split('\n').filter((l) => !l.trim().startsWith('--')).join('\n');
const header = file.slice(0, file.indexOf('SET NOCOUNT'));

describe('the rollback of the chart', () => {
  it('writes no new permission, so the general one never comes back', () => {
    expect(code).not.toMatch(/INSERT INTO dbo\.agent_talk_permission\b/i);
    expect(code).not.toMatch(/DELETE\s/i);
    expect(code.match(/UPDATE p SET[^;]*;/g)).toHaveLength(1);
    expect(header).toContain('does NOT come back');
    expect(header).toContain('BY HAND');
  });
  it('closes the pairs with every topic, and never removes a block', () => {
    expect(code).toContain('CASE WHEN b.id_to IS NOT NULL AND b.all_topics = 1 THEN 1 ELSE b.is_blocked END AS is_blocked');
    expect(code).not.toMatch(/is_blocked = 0\s*,/);
    expect(code).toContain('b.is_blocked = 1 OR p.all_topics > b.all_topics OR p.max_per_day > b.max_per_day');
  });
  it('writes the history of each change and checks the count', () => {
    expect(code.match(/INSERT INTO dbo\.agent_talk_log/g)).toHaveLength(2);
    expect(code).toContain('@logged <> (SELECT COUNT(*) FROM @next)');
  });
  it('runs as one transaction in the test database only', () => {
    expect(code).toMatch(/SET XACT_ABORT ON;\s+SET LOCK_TIMEOUT 5000;/);
    expect(code).toContain("DB_NAME() <> N'KRONOSDB_PRUEBAS' THROW");
    for (const part of ['BEGIN TRANSACTION;', 'COMMIT TRANSACTION;', 'ROLLBACK TRANSACTION;']) expect(code.split(part)).toHaveLength(2);
    expect(code).not.toMatch(/^\s*GO\s*$/im);
  });
});
