/** Safety rules of the SQL templates of the connector process. Text only: no database is used. */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';

const load = (name: string) =>
  readFileSync(new URL(`../sql/${name}`, import.meta.url), 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/--.*$/gm, '')
    .replace(/\s+/g, ' ');
const create = load('proceso-conectores-ia.template.sql');
const rollback = load('ia-access-process-rollback.template.sql');

describe.each([['create', create], ['rollback', rollback]])('%s template', (_name, sql) => {
  it('one batch with XACT_ABORT, LOCK_TIMEOUT and a database check before the transaction', () => {
    expect(sql).toMatch(/SET XACT_ABORT ON;/);
    expect(sql).toMatch(/SET LOCK_TIMEOUT 5000;/);
    expect(sql).not.toMatch(/\bGO\b/);
    expect(sql.indexOf('DB_NAME() <>')).toBeGreaterThan(-1);
    expect(sql.indexOf('DB_NAME() <>')).toBeLessThan(sql.indexOf('BEGIN TRANSACTION'));
  });

  it('validates before the final COMMIT, and any error rolls back and throws', () => {
    expect(sql.match(/BEGIN TRANSACTION/g)).toHaveLength(1);
    expect(sql).toMatch(/THROW 50006, 'Validation failed\. Everything is rolled back\.', 1; COMMIT TRANSACTION;/);
    expect(sql).toMatch(/BEGIN CATCH IF XACT_STATE\(\) <> 0 ROLLBACK TRANSACTION; THROW; END CATCH;\s*$/);
  });
});

describe('create template', () => {
  it('looks for the process in every category of the company before writing', () => {
    const search = /FROM process_category pc WITH \(UPDLOCK, HOLDLOCK\) JOIN company_category_request ccr .*? WHERE ccr\.id_company = @id_company AND (.*?) ORDER BY/.exec(create);
    expect(search?.[1]).toBe('LTRIM(RTRIM(pc.process)) = @process_name');
    expect(search!.index).toBeLessThan(create.indexOf('INSERT INTO'));
  });

  it('requires the four people to be active', () => {
    expect(create.match(/FROM \[user\] WHERE LOWER\(email\) = LOWER\(@\w+\) AND isActive = 1/g)).toHaveLength(4);
  });

  it('validates 1 process, 1 owner, 3 tasks and 3 assignees', () => {
    const validation = create.slice(create.lastIndexOf('INSERT INTO'), create.indexOf('THROW 50006'));
    expect([...validation.matchAll(/<> (\d)/g)].map((m) => Number(m[1]))).toEqual([1, 1, 3, 3]);
  });
});
