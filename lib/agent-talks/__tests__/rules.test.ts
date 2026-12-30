import { describe, expect, it } from 'vitest';
import catalog from '../../agent-access/function-catalog.json';
import { hasPersonalData } from '../personal-data';
import {
  ANY_TOPIC, cardHash, CLOSED_TOPICS, DEFAULT_PER_DAY, generalFor, limitsOf, questionHash, routeOf, TOPICS, validateAsk, validatePermission, withTopic, type Permission,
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
  const limits = (general: Permission | null, pair: Permission | null) => limitsOf(general, pair, 'sales', 'RYAN', NOW);
  expect(limits(everything, null)).toEqual([{ perDay: 100, scope: 'agent' }]);
  expect(limits(everything, permission())).toEqual([{ perDay: 100, scope: 'agent' }, { perDay: 5, scope: 'pair' }]);
  expect(limits(null, permission())).toEqual([{ perDay: 5, scope: 'pair' }]);
  expect(limits(null, null)).toEqual([{ perDay: DEFAULT_PER_DAY, scope: 'pair' }]);
  // A general permission that does not cover the topic does not lend its limit.
  expect(limits({ ...everything, allTopics: false, topics: [] }, permission())).toEqual([{ perDay: 5, scope: 'pair' }]);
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

it('keeps the permission for every agent only for the agents of the setting', () => {
  const block = { ...everything, blocked: true };
  expect(generalFor(everything, 'Chief', ['chief'])).toBe(everything);
  expect(generalFor(everything, 'other', ['chief'])).toBeNull();
  expect(generalFor(block, 'other', [])).toBe(block);
  const save = (change: object) => validatePermission({ from: 'b', to: null, allTopics: true, topics: [], maxPerDay: 5, endsAt: null, ...change }, ['a', 'b'], [], ['a'], ['RYAN'], NOW);
  expect(save({})).toHaveProperty('error');
  expect(save({ blocked: true })).toHaveProperty('value');
  expect(save({ from: 'a' })).toHaveProperty('value');
});

describe('validatePermission', () => {
  const body = { from: 'a', to: 'b', topics: [{ topic: 'sales', companies: ['RYAN'] }], maxPerDay: 10, endsAt: '2030-03-01' };
  const check = (change: object) => validatePermission({ ...body, ...change }, ['a', 'b', 'boss'], ['boss'], ['a'], ['RYAN'], NOW);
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
    'Comisión de JUAN PEREZ: 5.000.000', 'JUAN PEREZ, C.C. 79.123.456', 'Juan Pérez CC 79123456', '¿Cuánto le pagan a Juan Pérez?', '¿Cuánto le pagamos a Juan Pérez?', 'Ingreso mensual de Juan Pérez: 8.000.000',
    'Número de cuenta de Juan Pérez en Bancolombia', 'Juan Pérez está incapacitado', 'Suspendieron a Juan Pérez por tres días', 'comision de juan perez', 'COMISIONES DE ENERO: JUAN PEREZ 5.000.000',
    'Bonificación para Yurleidy Example', 'Honorarios de Juan Pérez', 'Embargo de María Example de la Cruz',
  ])('refuses: %s', (text) => expect(hasPersonalData(text)).toBe(true));
  it.each([
    '¿Qué órdenes de compra están abiertas?', '¿Cómo va el proyecto de nómina electrónica?', 'Existencias del lote 123', 'liquidación de aduana de la importación', 'Facturas vencidas del cliente',
    'dirección de entrega del pedido', 'Número de documento de la orden',
    'Comisiones totales de la empresa en enero', 'COMISIONES TOTALES DE LA EMPRESA EN ENERO', 'Total de Comisiones de LABORATORIOS RYAN', 'Ventas al cliente JUAN PEREZ', '¿Cuánto le vendimos a Juan Pérez en diciembre?',
    'Ingresos mensuales de la empresa', 'Bonificación comercial del cliente DROGUERIA ALEMANA LTDA', 'Comisiones de Banco Popular', '¿Cuánto le pagamos a Distribuidora Andina?', 'Número de cuenta contable 110505',
    'CC 510100 Mercadeo', 'Suspendieron el pedido de la Clínica San Juan', 'Costo total de la nómina de la empresa',
  ])('allows: %s', (text) => expect(hasPersonalData(text)).toBe(false));
  it.each([
    'c.c. ' + '1.'.repeat(6000), 'cc 1234 '.repeat(1500), 'cc' + ' '.repeat(12000), 'cc n' + '.'.repeat(12000), 'cuanto' + ' '.repeat(12000), 'numeros de '.repeat(1100),
    'comision '.repeat(1300), '1.234.567.'.repeat(1200), 'A.'.repeat(6000),
  ])('stays fast with a long text', (text) => {
    const start = performance.now();
    hasPersonalData(text);
    expect(performance.now() - start).toBeLessThan(500);
  });
});

describe('talkSettings', () => {
  it('is off without the switch or without the list of protected agents', () => {
    expect(talkSettings({})).toBeNull();
    expect(talkSettings({ AGENT_TALKS: 'on' })).toBeNull();
    expect(talkSettings({ AGENT_TALKS_PROTECTED: 'boss' })).toBeNull();
  });
  it('opens to nobody by default and keeps safe limits', () => {
    expect(talkSettings({ AGENT_TALKS: 'on', AGENT_TALKS_PROTECTED: 'Boss', AGENT_TALKS_TEXT_DAYS: '9999' }))
      .toEqual({ protectedAgents: ['boss'], people: [], readers: [], generalAgents: [], textDays: 90, cardHours: 24, timeoutSeconds: 180, reports: {}, reportsPerDay: 10, reportLength: 2000, reportHour: 17 });
    const wide = { AGENT_TALKS: 'on', AGENT_TALKS_PROTECTED: 'none', AGENT_TALKS_TEXT_DAYS: '91', AGENT_TALKS_CARD_HOURS: '25' };
    expect(talkSettings({ ...wide, AGENT_TALKS_TEXT_READERS: 'a,b,c' })).toMatchObject({ readers: [], textDays: 90, cardHours: 24 });
    expect(talkSettings({ ...wide, AGENT_TALKS_TEXT_READERS: 'a,b' })?.readers).toEqual(['a', 'b']);
  });
  it('reads who can report to each agent, and ignores a bad part', () => {
    const base = { AGENT_TALKS: 'on', AGENT_TALKS_PROTECTED: 'boss' };
    expect(talkSettings({ ...base, AGENT_TALKS_REPORTS: 'Boss: u1, u2;other:;u9;', AGENT_TALKS_REPORT_HOUR: '0' })).toMatchObject({ reports: { boss: ['u1', 'u2'] }, reportHour: 0 });
    expect(talkSettings({ ...base, AGENT_TALKS_REPORTS_PER_DAY: '900', AGENT_TALKS_REPORT_LENGTH: '90000', AGENT_TALKS_REPORT_HOUR: '24' }))
      .toMatchObject({ reportsPerDay: 10, reportLength: 2000, reportHour: 17 });
  });
});
