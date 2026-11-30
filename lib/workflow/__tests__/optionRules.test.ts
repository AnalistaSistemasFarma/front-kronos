import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { formatConsecutive, normalizePrefix, pickRules } from '../optionRules';

/** Option rules of flows (2026-11-24, Calidad OLP): consecutive AU/NC, SLA by classification, assignee by area. */
describe('Workflows · option rules', () => {
  it('the consecutive has a prefix and 4 digits (grows when needed)', () => {
    expect(formatConsecutive('AU', 7)).toBe('AU-0007');
    expect(formatConsecutive('NC', 12345)).toBe('NC-12345');
  });

  it('the prefix is upper-cased; empty = no consecutive; spaces or hyphens are rejected', () => {
    expect(normalizePrefix(' au ')).toBe('AU');
    expect(normalizePrefix('')).toBeNull();
    expect(() => normalizePrefix('A-U')).toThrow('prefijo');
    expect(() => normalizePrefix('DEMASIADOLARGO')).toThrow('prefijo');
  });

  it('the first rule by field and option order wins; without a prefix rule the flow prefix is used', () => {
    const rules = [
      { id_option: 2, prefix: null, sla_value: 8, sla_unit: 'business_days', order: 2001 },
      { id_option: 1, prefix: 'AU', sla_value: null, sla_unit: null, order: 1001 },
    ];
    expect(pickRules(rules, 'NC')).toEqual({ prefix: 'AU', sla: { value: 8, unit: 'business_days' } });
    expect(pickRules([rules[0]!], 'NC')).toEqual({ prefix: 'NC', sla: { value: 8, unit: 'business_days' } });
    expect(pickRules([], null)).toEqual({ prefix: null, sla: null });
  });
});

describe('Workflows · option rules · SQL', () => {
  const root = path.resolve(__dirname, '../../..');
  const read = (p: string) => readFileSync(path.join(root, p), 'utf8');
  const test = read('prisma/manual/2026-11-24-workflow-option-rules-TEST.sql');
  const prod = read('prisma/manual/2026-11-24-workflow-option-rules-PROD.sql');
  const rollback = read('prisma/manual/2026-11-24-workflow-option-rules-rollback.sql');
  const body = (s: string) => s.slice(s.indexOf('BEGIN TRY'));

  it('TEST and PROD carry the same body with their guard; only additive; rollback behind a flag', () => {
    expect(body(test)).toBe(body(prod));
    expect(prod.indexOf("DB_NAME() <> N'KRONOSDB'")).toBeLessThan(prod.indexOf('BEGIN TRY'));
    expect(body(prod)).not.toMatch(/DROP |DELETE FROM|UPDATE dbo\./);
    expect(body(prod)).toContain('CONSTRAINT UQ_task_option_assignee UNIQUE (id_task, id_option)');
    expect(rollback).toContain("SESSION_CONTEXT(N'workflow_option_rules_rollback_accepts_loss')");
    expect(rollback.indexOf('THROW 51823')).toBeLessThan(rollback.indexOf('DROP TABLE'));
  });

  it('the new objects are in the blue/green deploy list', () => {
    const o = JSON.parse(read('prisma/manual/objetos-requeridos.json')) as { columnas: string[][]; tablas: string[] };
    expect(o.columnas).toEqual(expect.arrayContaining([['requests_general', 'consecutive'], ['requests_general', 'sla_value'], ['process_category', 'consecutive_prefix']]));
    expect(o.tablas).toEqual(expect.arrayContaining(['process_option_rule', 'task_option_assignee', 'request_consecutive_counter']));
  });
});
