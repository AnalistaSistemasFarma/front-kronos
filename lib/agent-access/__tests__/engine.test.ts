import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { CATALOG, classify, decide, type AccessProfile, type AccessRule } from '../engine';
import { companyLabel } from '../../agent-controls/wording';
import { instanceCompanies } from '../companies';
import { companyCode, originText, scopeText, targetText, TEMPLATES, validateAccessRule } from '../rules';

const read = (file: string) => readFileSync(path.join(__dirname, file), 'utf8');
const hash = (text: string) => createHash('sha256').update(text).digest('hex');
const contract = JSON.parse(read('access-contract.json')) as {
  now: string;
  profiles: Record<string, AccessProfile>;
  rules: AccessRule[];
  cases: Array<{ agent: string; function: string | null; company: string | null; person: string | null; effect: string; origin: string; rule: number | null }>;
};
const now = new Date(contract.now);

describe('access contract', () => {
  it('is the same file and the same catalog that the agents test', () => {
    expect(hash(read('access-contract.json'))).toBe('444054959cbd5380e26d01da2d8f396e69bbdd96af139936716b3822774af40e');
    expect(hash(read('../function-catalog.json'))).toBe('978e68bab106b63280da1895c74357ebe2e495d89edede725d6924ca5111cb91');
  });

  it.each(contract.cases)('$agent $function $company $person → $effect ($origin)', (c) => {
    expect(decide(contract.rules, contract.profiles[c.agent], c.function, c.company, c.person, now)).toEqual({ effect: c.effect, origin: c.origin, rule: c.rule });
  });

  it('classifies a technical name and leaves an unknown one without function', () => {
    expect(classify('mcp__sapbo-olp__sap_query')).toEqual({ fn: 'sap.read', company: 'OLP' });
    expect(classify('Bash')).toEqual({ fn: 'system.shell', company: null });
    expect(classify('mcp__kronos-synerlink__agent_profile_image')).toEqual({ fn: 'agents.own-image', company: null });
    expect(classify('mcp__new__thing')).toEqual({ fn: null, company: null });
  });
});

describe('access rule form', () => {
  const form = (change: object = {}) => validateAccessRule({ scope: 'global', target_kind: 'function', target: 'sap.read', company: '*', effect: 'deny', reason: 'Prueba', ...change }, ['demo'], now);
  it('accepts each level', () => {
    expect(form()).toMatchObject({ value: { key: '*', person: null } });
    expect(form({ scope: 'template', key: Object.keys(TEMPLATES)[0], effect: 'allow' })).toHaveProperty('value');
    expect(form({ scope: 'person', key: '*', person: ' A@B.co ' })).toMatchObject({ value: { person: 'a@b.co' } });
  });
  it.each([
    [{ scope: 'all' }], [{ scope: 'agent', key: 'other' }], [{ scope: 'company', key: 'X' }], [{ scope: 'template', key: 'x' }], [{ scope: 'person', key: 'demo', person: 'x' }],
    [{ target: 'new.function' }], [{ target: 'messages.reply' }], [{ target_kind: 'all', effect: 'allow' }], [{ target_kind: 'area', target: 'x' }], [{ company: 'X' }],
    [{ target: 'mail.read', company: 'GSS' }], [{ effect: 'maybe' }], [{ reason: ' ' }], [{ ends_at: '2020-01-01' }],
  ])('rejects %o', (change) => {
    expect(form(change)).toHaveProperty('error');
  });
});

it('uses words and no names of people', () => {
  expect(read('../function-catalog.json')).not.toContain('@');
  const rule = contract.rules[0];
  expect(targetText(rule)).toBe('Consultar SAP');
  expect(scopeText(rule, (c) => c)).toBe('Plantilla Compras');
  expect(originText('template', rule)).toBe('Plantilla Compras');
  expect(CATALOG.functions.every((f) => CATALOG.areas.some((a) => a.id === f.area))).toBe(true);
});

it('reads the company from its name in the database', () => {
  expect(['FARMALOGICA S.A.', 'LABORATORIOS RYAN ', 'ONELATAMPHARMA', 'GSS', 'Otra'].map((n) => companyCode(n))).toEqual(['FARMALOGICA', 'RYAN', 'OLP', 'GSS', null]);
});

it('has the companies of the installation', () => {
  expect(instanceCompanies(undefined)).toContain('OLP');
  expect(instanceCompanies(' , bad code')).toContain('OLP');
  const own = instanceCompanies('ACME_LABS, ACME_LABS');
  expect(own).toEqual(['ACME_LABS']);
  expect(['Acme Labs S.A.S.', 'ONELATAMPHARMA', 'GSS'].map((n) => companyCode(n, own))).toEqual(['ACME_LABS', null, null]);
  expect(['ACME_LABS', 'GSS', 'RYAN'].map(companyLabel)).toEqual(['Acme Labs', 'GSS', 'Ryan']);
  const rule = (company: string) => validateAccessRule({ scope: 'global', target_kind: 'function', target: 'sap.read', company, effect: 'deny', reason: 'x' }, [], now, own);
  expect(rule('ACME_LABS')).toHaveProperty('value');
  expect(rule('GSS')).toHaveProperty('error');
});
