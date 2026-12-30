import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { evaluate, TURNS_MAX, validateRule, type Catalog, type ControlRule } from '../engine';
import { validateReport } from '../report';
import { ruleSentence } from '../wording';

const file = path.join(__dirname, 'contract.json');
const raw = readFileSync(file, 'utf8');
const contract = JSON.parse(raw) as {
  now: string;
  turns_max: number;
  catalog: Catalog;
  rule_sets: Record<string, ControlRule[]>;
  cases: Array<{ rules: string; person: string; tool: string; company: string | null; effect: string; rule: string }>;
};
const now = new Date(contract.now);
const rule = (change: object = {}) => ({ person: '*', target_kind: 'group', target: 'mail', company: '*', access: '*', effect: 'deny', reason: 'Pruebas', ends_at: null, ...change });
const check = (change: object = {}) => validateRule(contract.catalog, rule(change), now);

describe('agent controls contract', () => {
  it('is the same file that the agent runtime tests', () => {
    // Changed it on purpose? Copy it to the runtime repository and update the hash in both tests.
    expect(createHash('sha256').update(raw).digest('hex')).toBe('33d93e6aedae2494860eaf11ac15b567e16e3a63f680842a4eb0e258a77a6091');
  });

  it('has the same ceiling of daily turns', () => {
    expect(TURNS_MAX).toBe(contract.turns_max);
  });

  it.each(contract.cases)('$rules: $person $tool $company → $effect ($rule)', (c) => {
    const answer = evaluate(contract.catalog, contract.rule_sets[c.rules], c, now);
    expect(answer).toEqual({ effect: c.effect, rule: c.rule });
  });
});

describe('rule form', () => {
  it('accepts a restriction and cleans the reason', () => {
    expect(check({ reason: '  Cierre\n mensual ' })).toMatchObject({ value: { person: '*', reason: 'Cierre mensual' } });
  });

  it.each([
    [{ person: 'not-an-email' }, /persona/],
    [{ target_kind: 'tool', target: 'shell' }, /política base/],
    [{ company: 'OTHER' }, /empresa/],
    [{ company: 'OLP' }, /no trabaja por empresa/],
    [{ target: 'erp', access: 'write' }, /no afecta/],
    [{ reason: ' ' }, /motivo/],
    [{ ends_at: '2027-01-15T11:00:00Z' }, /posterior/],
    [{ effect: 'maybe' }, /efecto/],
  ])('rejects %o', (change, message) => {
    expect(check(change)).toMatchObject({ error: expect.stringMatching(message) });
  });

  it('never lets a permission exceed the base policy', () => {
    const allow = (change: object) => check({ effect: 'allow', target_kind: 'tool', ...change });
    expect(allow({ person: 'owner@example.com', target: 'note_send' })).toHaveProperty('value');
    expect(allow({ person: 'analyst@example.com', target: 'note_send' })).toMatchObject({ error: expect.stringMatching(/no puede superar/) });
    expect(allow({ person: 'owner@example.com', target: 'locked' })).toMatchObject({ error: expect.stringMatching(/no puede superar/) });
    expect(allow({ person: 'owner@example.com', target: 'mail_read' })).toMatchObject({ error: expect.stringMatching(/ya lo permite/) });
    expect(allow({ person: '*', target: 'note_send' })).toMatchObject({ error: expect.stringMatching(/persona concreta/) });
  });
});

describe('runtime report', () => {
  const report = { appliedRevision: 3, catalog: contract.catalog, usage: { turns: 2 }, blocks: [{ day: '2027-01-15', person: 'a@b.co', tool: 'x', company: 'none', rule: 'unknown-tool', attempts: 2 }] };
  it('accepts counts and rejects anything unexpected', () => {
    expect(validateReport(report)).not.toBeNull();
    expect(validateReport({ ...report, blocks: [{ ...report.blocks[0], attempts: 0 }] })).toBeNull();
    expect(validateReport({ ...report, catalog: { ...contract.catalog, rules: [{ id: 'x' }] } })).toBeNull();
    expect(validateReport(null)).toBeNull();
  });
  it('checks the connections and what is not connected', () => {
    const site = { company: 'OLP', kind: 'site', name: 'Main', access: 'read', limited_by: 'server', switch: { kind: 'tool', target: 'erp_query' } };
    const withCatalog = (extra: object) => validateReport({ ...report, catalog: { ...contract.catalog, ...extra } });
    expect(withCatalog({ connections: [site], not_connected: ['CRM'], groups: [{ ...contract.catalog.groups[0], no_connector: ['OLP'] }] })).not.toBeNull();
    expect(withCatalog({ connections: [{ ...site, limited_by: 'nobody' }] })).toBeNull();
    expect(withCatalog({ connections: [{ ...site, sha256: 'x' }] })).toBeNull();
    expect(withCatalog({ not_connected: [1] })).toBeNull();
  });
});

it('describes a rule in plain Spanish', () => {
  expect(ruleSentence(contract.catalog, contract.rule_sets.mixed[0])).toBe('Bloqueado para todas las personas: Correo. Escribir o crear. Todas las empresas.');
});
