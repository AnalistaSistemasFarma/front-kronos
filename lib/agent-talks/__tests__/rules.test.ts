import { describe, expect, it } from 'vitest';
import catalog from '../../agent-access/function-catalog.json';
import { hasPersonalData } from '../personal-data';
import {
  ANY_TOPIC, cardHash, CLOSED_TOPICS, DEFAULT_PER_DAY, limitOf, questionHash, routeOf, TOPICS, validateAsk, validatePermission, withTopic, type Permission,
} from '../rules';
import { talkSettings } from '../settings';

const NOW = new Date('2030-01-10T12:00:00Z');
const permission = (extra: Partial<Permission> = {}): Permission => ({ idTo: 2, blocked: false, allTopics: false, topics: [], maxPerDay: 5, endsAt: '2030-02-01T00:00:00.000Z', ...extra });
const everything = permission({ idTo: null, allTopics: true, endsAt: null, maxPerDay: 100 });

describe('topics', () => {
  it('point to functions of the shared catalog that only read and that are open', () => {
    const functions = catalog.functions as Array<{ id: string; area: string; kind: string }>;
    for (const topic of TOPICS) {
      const fn = functions.find((f) => f.id === topic.function);
      expect(fn?.kind, topic.id).toBe('read');
      expect(CLOSED_TOPICS).not.toContain(fn!.area);
      if (topic.function === 'sap.read') expect(topic.entities?.length).toBeGreaterThan(0);
    }
    expect(new Set(TOPICS.map((t) => t.id)).size).toBe(TOPICS.length);
  });
});

describe('routeOf', () => {
  it('answers directly with the general permission, for every agent and topic', () => {
    for (const topic of [...TOPICS.map((t) => t.id), ANY_TOPIC]) expect(routeOf(everything, null, topic, 'GSS', NOW)).toBe('direct');
  });
  it('asks the operator only when the permission is missing', () => {
    const sales = permission({ topics: [{ topic: 'sales', companies: ['RYAN'] }] });
    expect(routeOf(null, sales, 'sales', 'RYAN', NOW)).toBe('direct');
    expect(routeOf(null, sales, 'sales', 'FARMA', NOW)).toBe('card');
    expect(routeOf(null, sales, 'inventory', 'RYAN', NOW)).toBe('card');
    expect(routeOf(null, null, 'sales', 'RYAN', NOW)).toBe('card');
    expect(routeOf(null, { ...sales, endsAt: '2030-01-09T00:00:00.000Z' }, 'sales', 'RYAN', NOW)).toBe('card');
  });
  it('refuses a blocked pair without a card, also with the general permission', () => {
    expect(routeOf(everything, permission({ blocked: true }), 'sales', 'RYAN', NOW)).toBe('blocked');
    expect(routeOf({ ...everything, blocked: true }, null, 'sales', 'RYAN', NOW)).toBe('blocked');
  });
  it('gives no card for a topic that nobody can authorize', () => {
    expect(routeOf(null, null, 'mail', null, NOW)).toBe('topic');
    expect(routeOf(null, permission({ topics: [{ topic: 'sales', companies: null }] }), ANY_TOPIC, null, NOW)).toBe('topic');
  });
});

it('counts all the questions of an agent with the general permission, and each pair without it', () => {
  expect(limitOf(everything, null, NOW)).toEqual({ perDay: 100, scope: 'agent' });
  expect(limitOf(null, permission(), NOW)).toEqual({ perDay: 5, scope: 'pair' });
  expect(limitOf(null, null, NOW)).toEqual({ perDay: DEFAULT_PER_DAY, scope: 'pair' });
});

describe('withTopic', () => {
  it('adds one company to one topic and never widens another topic', () => {
    const next = withTopic(permission({ topics: [{ topic: 'sales', companies: ['RYAN'] }] }), 'inventory', 'FARMA', NOW);
    expect(routeOf(null, { ...next, idTo: 2 }, 'inventory', 'FARMA', NOW)).toBe('direct');
    expect(routeOf(null, { ...next, idTo: 2 }, 'sales', 'FARMA', NOW)).toBe('card');
  });
  it('does not bring back the topics of an ended permission', () => {
    const next = withTopic(permission({ endsAt: '2030-01-01T00:00:00.000Z', topics: [{ topic: 'treasury', companies: null }] }), 'sales', 'RYAN', NOW);
    expect(next.topics).toEqual([{ topic: 'sales', companies: ['RYAN'] }]);
    expect(next.endsAt).toBe('2031-01-10T12:00:00.000Z');
  });
});

describe('validateAsk', () => {
  const body = { to: 'other', topic: 'sales', company: 'RYAN', question: 'Open orders?', idConversation: 3, idMessage: 4, idempotencyKey: 'abcdefgh' };
  it('accepts a complete question and ignores a person in the request', () => {
    const r = validateAsk({ ...body, person: 'someone@example.com' }, ['RYAN']);
    expect('value' in r && r.value).not.toHaveProperty('person');
  });
  it.each([
    ['company', { company: 'NOPE' }], ['missing company', { company: null }], ['size', { question: 'x'.repeat(4001) }], ['key', { idempotencyKey: 'x' }],
    ['message', { idMessage: 0 }], ['topic', { topic: "x'; DROP" }], ['question', { question: ' ' }],
  ])('refuses a wrong %s', (_name, change) => expect(validateAsk({ ...body, ...change }, ['RYAN'])).toHaveProperty('error'));
});

describe('validatePermission', () => {
  const body = { from: 'a', to: 'b', topics: [{ topic: 'sales', companies: ['RYAN'] }], maxPerDay: 10, endsAt: '2030-03-01' };
  const check = (change: object) => validatePermission({ ...body, ...change }, ['a', 'b', 'boss'], ['boss'], ['RYAN'], NOW);
  it('accepts one pair, and one general permission without an end', () => {
    expect(check({})).toHaveProperty('value');
    expect(check({ to: null, allTopics: true, topics: [], endsAt: null })).toHaveProperty('value');
  });
  it.each([
    ['protected target', { to: 'boss' }], ['itself', { to: 'a' }], ['all topics for one pair', { allTopics: true }], ['closed topic', { topics: [{ topic: 'mail', companies: null }] }],
    ['repeated topic', { topics: [body.topics[0], body.topics[0]] }], ['no company', { topics: [{ topic: 'sales', companies: [] }] }], ['missing companies', { topics: [{ topic: 'sales' }] }],
    ['past end', { endsAt: '2029-01-01' }], ['no end', { endsAt: null }], ['limit', { maxPerDay: 0 }],
  ])('refuses %s', (_name, change) => expect(check(change)).toHaveProperty('error'));
});

it('changes the hash of a card when a question arrives or changes', () => {
  const one = [{ id: 1, hash: 'a' }];
  expect(cardHash(9, one)).not.toBe(cardHash(9, [...one, { id: 2, hash: 'b' }]));
  expect(cardHash(9, one)).not.toBe(cardHash(8, one));
  const base = { to: 'x', topic: 'sales', company: 'RYAN', question: 'q' };
  expect(questionHash(base)).not.toBe(questionHash({ ...base, company: 'FARMA' }));
});

describe('hasPersonalData', () => {
  it.each([
    '¿Cuánto gana el gerente?', 'Salario de Juana Example', 'sueldos del área', 'el desprendible de pago de enero', '¿Quién tiene incapacidad esta semana?', 'historia clínica de un paciente',
    'proceso disciplinario abierto', 'llamados de atención', 'número de cédula', 'dirección de residencia de un empleado', 'la nómina de cada empleado', 'bonificación de Juana Example',
    'comisiones por vendedor', 'cuenta bancaria del trabajador', 'What is her salary?', 'SALÁRIO básico',
  ])('refuses: %s', (text) => expect(hasPersonalData(text)).toBe(true));
  it.each([
    '¿Qué órdenes de compra están abiertas?', '¿Cómo va el proyecto de nómina electrónica?', 'Existencias del lote 123', 'liquidación de aduana de la importación', 'Facturas vencidas del cliente',
    'dirección de entrega del pedido', 'Número de documento de la orden',
  ])('allows: %s', (text) => expect(hasPersonalData(text)).toBe(false));
});

describe('talkSettings', () => {
  it('is off without the switch or without the list of protected agents', () => {
    expect(talkSettings({})).toBeNull();
    expect(talkSettings({ AGENT_TALKS: 'on' })).toBeNull();
    expect(talkSettings({ AGENT_TALKS_PROTECTED: 'boss' })).toBeNull();
  });
  it('opens to nobody by default and keeps safe limits', () => {
    expect(talkSettings({ AGENT_TALKS: 'on', AGENT_TALKS_PROTECTED: 'Boss', AGENT_TALKS_TEXT_DAYS: '9999' }))
      .toEqual({ protectedAgents: ['boss'], people: [], readers: [], textDays: 90, cardHours: 24, timeoutSeconds: 180 });
  });
});
