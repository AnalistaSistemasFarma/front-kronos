import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import catalog from '../../agent-access/function-catalog.json';
import { hasPersonalData } from '../personal-data';
import {
  ANY_TOPIC, canAlways, cardHash, CLOSED_TOPICS, defaultPermission, generalFor, isExplicit, isSamePermission, limitsOf, mayAsk, questionHash, routeOf, TOPICS, validateAsk, validatePermission, withTopic, type Permission,
} from '../rules';
import phrases from './personal-data-phrases.json';
import { followsReports, readersOf, receivers, reportersFor, talkSettings } from '../settings';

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

  it('has the activity of the agent: no company, and its counts pass the check of personal data', () => {
    const topic = TOPICS.find((t) => t.id === 'activity');
    expect(topic?.byCompany).toBeFalsy();
    const days = Array.from({ length: 14 }, (_, i) => `- 2030-01-${10 + i}: 48 turnos (21 de chat, 27 en proyectos), 2 proyectos. Consultas y acciones por categoría: SAP (producción) 52, Correo del usuario 12.`);
    expect(hasPersonalData(`Actividad de este agente, hora de Bogotá.\n${days.join('\n')}\nTareas programadas activas ahora: 0.`)).toBe(false);
  });
});

describe('routeOf', () => {
  it('answers directly with the general permission, for every agent and every topic without its own permission', () => {
    for (const topic of [...TOPICS.filter((t) => !t.explicit).map((t) => t.id), ANY_TOPIC]) expect(routeOf(everything, null, topic, 'GSS', NOW)).toBe('direct');
  });
  it('says what a live permission does not have: the topic, or the company of that topic', () => {
    const sales = permission({ topics: [{ topic: 'sales', companies: ['RYAN'] }] });
    expect(routeOf(null, sales, 'sales', 'RYAN', NOW)).toBe('direct');
    for (const company of ['FARMA', null]) expect(routeOf(null, sales, 'sales', company, NOW)).toBe('company-missing');
    expect(routeOf(null, sales, 'inventory', 'RYAN', NOW)).toBe('topic-missing');
    expect(routeOf(null, permission(), 'sales', 'RYAN', NOW)).toBe('topic-missing');
    // An ended permission says nothing about its topics.
    expect(routeOf(permission({ idTo: null, topics: [{ topic: 'inventory', companies: null }] }), { ...sales, endsAt: '2030-01-09T00:00:00.000Z' }, 'sales', 'FARMA', NOW)).toBe('topic-missing');
  });
  it('is closed without a live permission, also after its end', () => {
    const ended = permission({ topics: [{ topic: 'sales', companies: null }], endsAt: '2030-01-09T00:00:00.000Z' });
    for (const topic of TOPICS.map((t) => t.id)) {
      expect(routeOf(null, null, topic, 'RYAN', NOW)).toBe('blocked');
      expect(routeOf(null, ended, topic, 'RYAN', NOW)).toBe('blocked');
      expect(routeOf({ ...everything, endsAt: ended.endsAt }, ended, topic, 'RYAN', NOW)).toBe('blocked');
    }
  });
  it('refuses a blocked pair, also with the general permission', () => {
    expect(routeOf(everything, permission({ blocked: true }), 'sales', 'RYAN', NOW)).toBe('blocked');
    expect(routeOf({ ...everything, blocked: true }, null, 'sales', 'RYAN', NOW)).toBe('blocked');
  });
  it('refuses a topic that nobody can authorize', () => {
    expect(routeOf(null, null, 'mail', null, NOW)).toBe('topic');
    expect(routeOf(null, permission({ topics: [{ topic: 'sales', companies: null }] }), ANY_TOPIC, null, NOW)).toBe('topic');
  });
});

it('counts all the questions of an agent with the general permission, and each pair without it', () => {
  const limits = (general: Permission | null, pair: Permission | null) => limitsOf(general, pair, 'sales', 'RYAN', NOW);
  expect(limits(everything, null)).toEqual([{ perDay: 100, scope: 'agent' }]);
  expect(limits(everything, permission())).toEqual([{ perDay: 100, scope: 'agent' }, { perDay: 5, scope: 'pair' }]);
  expect(limits(null, permission())).toEqual([{ perDay: 5, scope: 'pair' }]);
  expect(limits(null, null)).toEqual([{ perDay: 20, scope: 'pair' }]);
  // A general permission that does not cover the topic does not lend its limit.
  expect(limits({ ...everything, allTopics: false, topics: [] }, permission())).toEqual([{ perDay: 5, scope: 'pair' }]);
});

describe('the work notes of an agent', () => {
  const NOTES = 'work_notes';
  const grant = { topic: NOTES, companies: null };
  const pair = permission({ topics: [grant] });
  it('is the only topic with its own permission', () => {
    expect(TOPICS.filter((t) => t.explicit).map((t) => t.id)).toEqual([NOTES]);
    expect(isExplicit(NOTES) && !isExplicit('sales') && !isExplicit(ANY_TOPIC)).toBe(true);
  });
  it('passes only with a live permission of the pair that names it', () => {
    expect(routeOf(null, pair, NOTES, null, NOW)).toBe('direct');
    expect(routeOf(everything, pair, NOTES, null, NOW)).toBe('direct');
    expect(limitsOf(everything, pair, NOTES, null, NOW)).toEqual([{ perDay: 5, scope: 'pair' }]);
  });
  it.each<[string, Permission | null, Permission | null]>([
    ['no permission', null, null],
    ['an ended permission alone', null, permission({ topics: [grant], endsAt: '2030-01-10T12:00:00.000Z' })],
    ['a blocked pair', everything, permission({ topics: [grant], blocked: true })],
    ['a general block', { ...everything, blocked: true }, pair],
  ])('has no way at all with %s', (_name, general, own) => expect(routeOf(general, own, NOTES, null, NOW)).toBe('blocked'));
  it.each<[string, Permission | null, Permission | null]>([
    ['a permission for another topic', null, permission({ topics: [{ topic: 'sales', companies: null }] })],
    ['a pair with every topic', null, permission({ allTopics: true })],
    ['the general permission', everything, null],
    ['the general permission and a pair for another topic', everything, permission({ topics: [{ topic: 'sales', companies: null }] })],
    ['a general permission that names it', permission({ idTo: null, topics: [grant] }), null],
    ['an ended permission', everything, permission({ topics: [grant], endsAt: '2030-01-10T12:00:00.000Z' })],
    ['a permission without an end', null, permission({ topics: [grant], endsAt: null })],
    ['a withdrawn permission', everything, permission({ topics: [] })],
  ])('says that the topic is missing with %s', (_name, general, own) => expect(routeOf(general, own, NOTES, null, NOW)).toBe('topic-missing'));
  it('does not come with a permission for all the topics at once', () => {
    expect(routeOf(null, pair, ANY_TOPIC, null, NOW)).toBe('topic');
  });
  it('is turned on for one agent, with an end', () => {
    const save = (change: object) => validatePermission({ from: 'a', to: 'b', topics: [grant], maxPerDay: 5, endsAt: '2030-02-01T00:00:00.000Z', ...change }, ['a', 'b'], [], ['RYAN'], NOW);
    expect(save({})).toMatchObject({ value: { topics: [grant] } });
    expect(save({ to: null })).toEqual({ error: 'Escoja un agente. No hay permisos para todos los agentes a la vez.' });
    expect(save({ endsAt: null })).toEqual({ error: 'Falta la fecha de vencimiento.' });
  });
});

describe('withTopic', () => {
  it('adds one company to one topic and never widens another topic', () => {
    const next = withTopic(permission({ topics: [{ topic: 'sales', companies: ['RYAN'] }] }), 'inventory', 'FARMA');
    expect(routeOf(null, { ...next, idTo: 2 }, 'inventory', 'FARMA', NOW)).toBe('direct');
    expect(routeOf(null, { ...next, idTo: 2 }, 'sales', 'FARMA', NOW)).toBe('company-missing');
  });
  it('does not change the end or the daily limit', () => {
    expect(withTopic(permission(), 'sales', 'RYAN')).toMatchObject({ topics: [{ topic: 'sales', companies: ['RYAN'] }], endsAt: permission().endsAt, maxPerDay: 5 });
  });
  it('is only for a pair that an administrator opened', () => {
    expect(canAlways(permission(), NOW)).toBe(true);
    for (const pair of [null, permission({ endsAt: '2030-01-01T00:00:00.000Z' }), permission({ blocked: true })]) expect(canAlways(pair, NOW)).toBe(false);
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

it('a row for every agent only closes', () => {
  const block = { ...everything, blocked: true };
  expect(generalFor(everything)).toBeNull();
  expect(generalFor(null)).toBeNull();
  expect(generalFor(block)).toBe(block);
  const save = (change: object) => validatePermission({ from: 'b', to: null, allTopics: true, topics: [], maxPerDay: 5, endsAt: null, ...change }, ['a', 'b'], [], ['RYAN'], NOW);
  expect(save({})).toHaveProperty('error');
  expect(save({ blocked: true })).toHaveProperty('value');
  // The block goes away and opens nothing.
  expect(save({ allTopics: false })).toMatchObject({ value: { blocked: false, allTopics: false, topics: [] } });
});

describe('validatePermission', () => {
  const body = { from: 'a', to: 'b', topics: [{ topic: 'sales', companies: ['RYAN'] }], maxPerDay: 10, endsAt: '2030-03-01' };
  const check = (change: object) => validatePermission({ ...body, ...change }, ['a', 'b', 'boss'], ['boss'], ['RYAN'], NOW);
  it('accepts one pair, also with every topic and without an end', () => {
    expect(check({})).toHaveProperty('value');
    expect(check({ allTopics: true, topics: [], endsAt: null })).toMatchObject({ value: { to: 'b', allTopics: true, endsAt: null } });
  });
  it.each([
    ['protected target', { to: 'boss' }], ['itself', { to: 'a' }], ['every agent at once', { to: null, allTopics: true, topics: [], endsAt: null }], ['closed topic', { topics: [{ topic: 'mail', companies: null }] }],
    ['repeated topic', { topics: [body.topics[0], body.topics[0]] }], ['no company', { topics: [{ topic: 'sales', companies: [] }] }], ['missing companies', { topics: [{ topic: 'sales' }] }],
    ['past end', { endsAt: '2029-01-01' }], ['work notes without an end', { topics: [{ topic: 'work_notes', companies: null }], endsAt: null }], ['limit', { maxPerDay: 0 }],
  ])('refuses %s', (_name, change) => expect(check(change)).toHaveProperty('error'));
});

it('changes the hash of a card when a question arrives or changes', () => {
  const one = [{ id: 1, hash: 'a' }];
  expect(cardHash(9, one)).not.toBe(cardHash(9, [...one, { id: 2, hash: 'b' }]));
  expect(cardHash(9, one)).not.toBe(cardHash(8, one));
  const base = { to: 'x', topic: 'sales', company: 'RYAN', question: 'q' };
  expect(questionHash(base)).not.toBe(questionHash({ ...base, company: 'FARMA' }));
});

describe('isSamePermission', () => {
  it('compares every rule, and a new permission with nothing', () => {
    expect(isSamePermission(permission(), { ...permission(), to: 'other' })).toBe(true);
    for (const more of [{ blocked: true }, { allTopics: true }, { maxPerDay: 6 }, { endsAt: null }, { topics: [{ topic: 'sales', companies: ['RYAN'] }] }]) expect(isSamePermission(permission(more), { ...permission(), to: 'other' })).toBe(false);
    expect(isSamePermission(null, null)).toBe(true);
    expect(isSamePermission(permission(), null)).toBe(false);
    for (const seen of [undefined, 'x']) expect(isSamePermission(null, seen)).toBe(false);
  });
  it('the row of every agent without a block counts as no permission', () => {
    expect(isSamePermission(permission({ idTo: null }), null)).toBe(true);
    expect(isSamePermission(permission({ idTo: null, blocked: true }), null)).toBe(false);
    expect(isSamePermission(null, { ...permission(), to: null })).toBe(true);
  });
});

describe('hasPersonalData', () => {
  it('has the same rules and phrases as the runtime of the agents', () => {
    const hash = (file: string) => createHash('sha256').update(readFileSync(path.join(__dirname, file))).digest('hex');
    // Change these files in both repositories, together with these values.
    expect(hash('../personal-data-rules.json')).toBe('92e9a50ba1181987a1cbe0656b660063e43886fe485850c97748371607804266');
    expect(hash('personal-data-phrases.json')).toBe('7a95f07d5eddf263f3f8c3ad2b48dec73b530bfa5b771a931b3ca1f0de5f7622');
  });
  it.each(phrases.refuse)('refuses: %s', (text) => expect(hasPersonalData(text)).toBe(true));
  it.each(phrases.pass)('allows: %s', (text) => expect(hasPersonalData(text)).toBe(false));
  it.each([
    'c.c. ' + '1.'.repeat(6000), 'cc 1234 '.repeat(1500), 'cc' + ' '.repeat(12000), 'cc n' + '.'.repeat(12000), 'cuanto' + ' '.repeat(12000), 'numeros de '.repeat(1100),
    'comision '.repeat(1300), '1.234.567.'.repeat(1200), 'A.'.repeat(6000), 'JUAN '.repeat(2400), 'cuanto le pagan '.repeat(750), 'nit '.repeat(3000), 'vive en '.repeat(1500),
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
      .toEqual({ protectedAgents: ['boss'], openByDefault: false, people: [], readers: [], editors: [], textDays: 90, timeoutSeconds: 180, generalPerMessage: 10, reports: {}, reportReaders: {}, reportsPerDay: 10, reportLength: 2000, reportHour: 17, pushEveryReport: false, tellAnswers: false });
    const wide = { AGENT_TALKS: 'on', AGENT_TALKS_PROTECTED: 'none', AGENT_TALKS_TEXT_DAYS: '91', };
    expect(talkSettings({ ...wide, AGENT_TALKS_TEXT_READERS: 'a,b,c' })).toMatchObject({ readers: [], textDays: 90 });
    for (const value of ['', 'a,b,c']) expect(talkSettings({ ...wide, AGENT_TALKS_EDITORS: value })?.editors).toEqual([]);
    expect(talkSettings({ ...wide, AGENT_TALKS_EDITORS: 'a, b' })?.editors).toEqual(['a', 'b']);
    expect(talkSettings({ ...wide, AGENT_TALKS_TEXT_READERS: 'a,b' })?.readers).toEqual(['a', 'b']);
  });
  it('opens the pairs without a permission only with the exact word', () => {
    const read = (value?: string) => talkSettings({ AGENT_TALKS: 'on', AGENT_TALKS_PROTECTED: 'none', AGENT_TALKS_DEFAULT: value })?.openByDefault;
    expect([undefined, '', 'closed', 'on', 'OPEN', 'open', ' open '].map(read)).toEqual([false, false, false, false, false, true, true]);
  });
  it('keeps the questions of one message between 3 and 20', () => {
    const read = (value: string) => talkSettings({ AGENT_TALKS: 'on', AGENT_TALKS_PROTECTED: 'none', AGENT_TALKS_GENERAL_PER_MESSAGE: value })?.generalPerMessage;
    expect(['3', '20', '2', '21', 'x'].map(read)).toEqual([3, 20, 10, 10, 10]);
  });
  it('opens a directed pair and other readers only by configuration', () => {
    const s = talkSettings({ AGENT_TALKS: 'on', AGENT_TALKS_PROTECTED: 'boss', AGENT_TALKS_PEOPLE: 'p1', AGENT_TALKS_REPORTS: 'boss:u1; asker > other:u2', AGENT_TALKS_REPORT_READERS: 'other:u3' })!;
    expect(reportersFor(s, 'any', 'Boss')).toEqual(['u1']);
    expect(reportersFor(s, 'Asker', 'other')).toEqual(['u2']);
    expect(reportersFor(s, 'any', 'other')).toEqual([]);
    expect(reportersFor(s, 'other', 'asker')).toEqual([]);
    expect(reportersFor(s, 'any', 'constructor')).toEqual([]);
    expect(receivers(s)).toEqual(['boss', 'other']);
    expect([readersOf(s, 'boss'), readersOf(s, 'OTHER')]).toEqual([[], ['u3']]);
  });
  it('gives the reports to nobody when the entry is not right', () => {
    const read = (value: string) => readersOf(talkSettings({ AGENT_TALKS: 'on', AGENT_TALKS_PROTECTED: 'boss', AGENT_TALKS_PEOPLE: 'p1', AGENT_TALKS_REPORT_READERS: value })!, 'boss');
    expect(['Boss: u1, u2;', 'boss:u1;boss:u2', 'boss:u1,u1'].map(read)).toEqual([['u1', 'u2'], ['u1', 'u2'], ['u1']]);
    expect(['', 'boss', 'boss:', 'boss:u1,', 'boss:u1,,u2', 'boss:u1 u2', 'boss:u1:u2', 'boss:u1,u2,u3', 'boss:u1,u2;boss:u3', 'boss:u1;boss:'].map(read)).toEqual(Array(10).fill([]));
    // Two people in total, not two for each agent.
    expect(['boss:u1;other:u2', 'boss:u1,u2;other:u2,u1', 'boss:u1;other:u2,u3', 'boss:u1,u2;other:u3', 'boss:u1;other:u2;third:u3'].map(read)).toEqual([['u1'], ['u1', 'u2'], [], [], []]);
  });
  it('makes only the chats of these people ask for notices', () => {
    const s = talkSettings({ AGENT_TALKS: 'on', AGENT_TALKS_PROTECTED: 'boss', AGENT_TALKS_REPORTS: 'boss:u1', AGENT_TALKS_REPORT_READERS: 'boss:u2' });
    expect([followsReports(s, 'u1'), followsReports(s, 'u2'), followsReports(s, 'u3'), followsReports(null, 'u1')]).toEqual([true, true, false, false]);
  });
  it('sends every push and the line of the answers only with the exact word', () => {
    const read = (push: string, answers: string) => { const s = talkSettings({ AGENT_TALKS: 'on', AGENT_TALKS_PROTECTED: 'boss', AGENT_TALKS_REPORT_PUSH: push, AGENT_TALKS_ANSWERED_NOTICE: answers }); return [s?.pushEveryReport, s?.tellAnswers]; };
    expect([read('all', 'on'), read('true', 'true')]).toEqual([[true, true], [false, false]]);
  });
  it('reads who can report to each agent, and ignores a bad part', () => {
    const base = { AGENT_TALKS: 'on', AGENT_TALKS_PROTECTED: 'boss' };
    expect(talkSettings({ ...base, AGENT_TALKS_REPORTS: 'Boss: u1, u2;other:;u9;', AGENT_TALKS_REPORT_HOUR: '0' })).toMatchObject({ reports: { boss: ['u1', 'u2'] }, reportHour: 0 });
    expect(talkSettings({ ...base, AGENT_TALKS_REPORTS_PER_DAY: '900', AGENT_TALKS_REPORT_LENGTH: '90000', AGENT_TALKS_REPORT_HOUR: '24' }))
      .toMatchObject({ reportsPerDay: 10, reportLength: 2000, reportHour: 17 });
  });
});

describe('open by default', () => {
  const route = (general: Permission | null, pair: Permission | null, topic = 'sales', company: string | null = 'RYAN') => routeOf(general, pair, topic, company, NOW, true);
  it('a pair without a stored permission may ask about every topic and company', () => {
    for (const topic of TOPICS) expect(route(null, null, topic.id, topic.byCompany ? 'RYAN' : null)).toBe('direct');
    expect(route(null, null, ANY_TOPIC, null)).toBe('direct');
    expect(route(null, null, 'payroll')).toBe('topic');
  });
  it('a stored permission limits, and one that ended stays closed', () => {
    expect(route(null, permission({ topics: [{ topic: 'stock', companies: null }] }))).toBe('topic-missing');
    expect(route(null, permission({ topics: [{ topic: 'sales', companies: ['GSS'] }] }))).toBe('company-missing');
    expect(route(null, permission({ allTopics: true, endsAt: '2030-01-09T00:00:00.000Z' }))).toBe('blocked');
  });
  it('a stored permission for every topic, without an end, never allows less than the default', () => {
    const all = permission({ allTopics: true, topics: [], endsAt: null });
    for (const topic of TOPICS) expect(route(null, all, topic.id, topic.byCompany ? 'RYAN' : null)).toBe('direct');
    expect(routeOf(null, all, 'work_notes', null, NOW)).toBe('topic-missing');
    expect(route(null, { ...all, endsAt: '2030-02-01T00:00:00.000Z' }, 'work_notes', null)).toBe('topic-missing');
    expect(route(permission({ idTo: null, blocked: true }), all)).toBe('blocked');
  });
  it('a block wins, of the pair or of the agent', () => {
    expect(route(null, permission({ blocked: true }))).toBe('blocked');
    expect(route(permission({ idTo: null, blocked: true }), null)).toBe('blocked');
  });
  it('the list of agents follows the same rule', () => {
    const list: Array<[Permission[], boolean]> = [
      [[], true], [[permission({ allTopics: true })], true], [[permission()], false], [[permission({ blocked: true })], false],
      [[permission({ idTo: null, blocked: true })], false], [[permission({ allTopics: true, endsAt: '2030-01-09T00:00:00.000Z' })], false], [[permission({ idTo: 3, blocked: true })], true],
    ];
    for (const [stored, expected] of list) expect(mayAsk(stored, 2, NOW, true)).toBe(expected);
    expect(mayAsk([], 2, NOW)).toBe(false);
  });
  it('the default in the shape of a permission has every topic and the highest limit, and a stored limit still wins', () => {
    expect(defaultPermission(2)).toMatchObject({ idTo: 2, allTopics: true, topics: [{ topic: 'work_notes', companies: null }], maxPerDay: 1000, endsAt: null });
    expect(limitsOf(null, null, 'sales', 'RYAN', NOW, true)).toEqual([{ perDay: 1000, scope: 'pair' }]);
    expect(limitsOf(null, permission({ allTopics: true, maxPerDay: 20 }), 'sales', 'RYAN', NOW, true)).toEqual([{ perDay: 20, scope: 'pair' }]);
    expect(limitsOf(permission({ idTo: null, allTopics: true, maxPerDay: 7 }), null, 'sales', 'RYAN', NOW, true)).toEqual([{ perDay: 7, scope: 'agent' }]);
  });
  it('a permission without a limit gets the one of the mode', () => {
    const limit = (open?: boolean) => validatePermission({ from: 'a', to: 'b', allTopics: true }, ['a', 'b'], [], ['RYAN'], NOW, open);
    expect(limit()).toMatchObject({ value: { maxPerDay: 20 } });
    expect(limit(true)).toMatchObject({ value: { maxPerDay: 1000 } });
  });
});
