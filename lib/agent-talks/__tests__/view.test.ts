import { describe, expect, it } from 'vitest';
import {
  addPage, agentsWithout, allowedBy, authorizedBy, cardsFor, changeOf, companiesText, deadline, defaultChange, duration, exchangeGroups, exchangeNotes, exchangeReason, exchangeRow, exchangeTitle, flipped, formOf, formTopics, matches, moment, permissionGroups, permissionNotes, readForm, timeline, toldText, toggleTopic, withoutNote,
  type Exchange, type TalkCardDto, type TalkPermission, type TalkQuestion, type TalkReport, type TalksData,
} from '../view';

const NOW = new Date('2026-12-30T16:00:00Z'); // 11:00 in Bogota
const agent = (code: string, more = {}) => ({ code, name: code.toUpperCase(), avatarUrl: null, avatarVersion: null, canReceive: true, ...more });
const topics = [{ id: 'sales', label: 'Ventas', byCompany: true }, { id: 'stock', label: 'Inventario', byCompany: true }, { id: 'cases', label: 'Casos', byCompany: false }];
const permission = (more: Partial<TalkPermission> = {}): TalkPermission => ({
  from: 'a', fromName: 'A', to: 'b', toName: 'B', blocked: false, allTopics: false, topics: [{ topic: 'sales', companies: ['X'] }], maxPerDay: 20, today: 0, endsAt: '2027-03-01T04:59:59.000Z', lastUse: null, changedBy: 'Admin', changedAt: '2026-12-29T15:00:00Z', ...more,
});
const closed = permission({ to: null, toName: null, blocked: true, topics: [], endsAt: null });
const data = (permissions: TalkPermission[]): TalksData => ({ agents: [agent('a', { canReceive: false }), agent('b'), agent('c')], topics, companies: ['X', 'Y'], permissions, questions: [], reports: [], canReadTexts: false, canEdit: true, timeoutSeconds: 180 });
const question = (id: number, at: string, more: Partial<TalkQuestion> = {}): TalkQuestion => ({
  id, at, from: 'a', fromName: 'A', to: 'b', toName: 'B', person: 'Person One', topic: 'sales', topicLabel: 'Ventas', company: 'X', status: 'answered', result: null, route: 'direct', seconds: 9, decision: null, decidedBy: null, decidedAt: null, ...more,
});
const report = (id: number, at: string, more: Partial<TalkReport> = {}): TalkReport => ({
  id, at, from: 'b', fromName: 'B', to: 'a', toName: 'A', person: 'Person One', topic: 'cases', topicLabel: 'Casos', company: null, status: 'received', result: null, urgent: false, told: 1, toldAt: null, seenAt: null, ...more,
});
const all = { search: '', result: 'all', kind: 'all', pair: null } as const;

describe('text helpers', () => {
  it('searches without accents or capitals, and every word counts', () => {
    expect(matches('tesoreria ANA', 'Ana', 'Tesorería')).toBe(true);
    expect(matches('ana ventas', 'Ana', 'Tesorería')).toBe(false);
    expect(matches('', 'Ana')).toBe(true);
  });
  it('uses the day of Bogota', () => {
    expect(moment('2026-12-30T05:30:00Z', NOW)).toBe('hoy, 00:30');
    expect(moment('2026-12-30T04:30:00Z', NOW)).toBe('ayer, 23:30');
    expect(deadline('2026-12-31T16:05:00Z', NOW)).toBe('mañana a las 11:05');
    expect(duration(75)).toBe('1 min 15 s');
  });
});

describe('permissions', () => {
  it('shows the block of every agent first, and counts what is active', () => {
    const [group] = permissionGroups(data([permission(), closed]), 'asks', '', NOW);
    expect(group).toMatchObject({ title: 'A pregunta a', count: '1 de 2 activos' });
    expect(group.rows[0].to).toBeNull();
    expect(permissionGroups(data([permission()]), 'answers', '', NOW)[0].title).toBe('B responde a');
  });
  it('marks only what needs attention', () => {
    expect(permissionNotes(permission(), NOW)).toEqual([{ text: '1 tema. Sin usar' }]);
    expect(permissionNotes(permission({ endsAt: '2027-01-02T16:00:00Z' }), NOW)).toEqual([{ text: 'Vence en 3 días.', tone: 'risk' }]);
    expect(permissionNotes(permission({ endsAt: '2026-12-30T15:00:00Z' }), NOW)[0].text).toBe('Vencido');
    expect(permissionNotes(permission({ blocked: true }), NOW)[0].text).toBe('Bloqueado');
  });
  it('open by default: unblocking gives back the default, and the row says it', () => {
    const shut = permission({ blocked: true, topics: [], endsAt: null, maxPerDay: 3 });
    const back = { from: 'a', to: 'b', blocked: false, allTopics: true, topics: [], maxPerDay: 1000, endsAt: null };
    expect(defaultChange(shut)).toEqual(back);
    expect(flipped(shut, NOW, topics, true)).toEqual(back);
    expect(flipped(shut, NOW, topics)).toBeNull();
    expect(flipped(permission(), NOW, topics, true)).toMatchObject({ blocked: true, allTopics: false });
    expect(flipped({ ...closed, allTopics: true }, NOW, topics, true)).toMatchObject({ to: null, allTopics: false });
    expect(permissionNotes(permission(back), NOW, topics, true)).toEqual([{ text: 'Abierto por defecto. Sin usar' }]);
    expect(permissionNotes(permission(back), NOW, topics)).toEqual([{ text: 'Todos los temas. Sin usar' }]);
    expect(permissionNotes(permission({ ...back, maxPerDay: 20 }), NOW, topics, true)).toEqual([{ text: 'Todos los temas. Sin usar' }]);
  });
  it('lists the agents without permissions and says why one cannot answer', () => {
    const d = data([closed]);
    expect(agentsWithout(d, 'asks', '').map((x) => x.code)).toEqual(['b', 'c']);
    expect(withoutNote(d.agents[0], 'answers', true)).toBe('Protegido. Nadie puede preguntarle');
    expect(withoutNote(d.agents[1], 'answers', true)).toBe('Agregar permiso');
    expect(withoutNote(d.agents[1], 'answers', false)).toBe('Sin permisos');
  });
  it('a topic switch never gives more companies than the person sees', () => {
    expect(toggleTopic(permission().topics, topics[1], topics)).toEqual([{ topic: 'sales', companies: ['X'] }, { topic: 'stock', companies: ['X'] }]);
    expect(toggleTopic([], topics[1], topics)).toBeNull();
    expect(toggleTopic([{ topic: 'sales', companies: ['X'] }, { topic: 'other', companies: null }], topics[0], topics)).toEqual([{ topic: 'other', companies: null }]);
    expect(companiesText(permission({ topics: [{ topic: 'sales', companies: ['X'] }, { topic: 'stock', companies: null }] }), topics, (c) => c)).toBe('Cambia según el tema');
  });
  it('a topic with its own permission shows beside all topics, and unblocking does not open it again', () => {
    const catalog = [...topics, { id: 'notes', label: 'Notas', byCompany: false, explicit: true }];
    const own = permission({ allTopics: true, topics: [{ topic: 'notes', companies: null }] });
    expect(permissionNotes(own, NOW, catalog)[0].text).toBe('Todos los temas, y notas. Sin usar');
    expect(permissionNotes({ ...own, endsAt: null }, NOW, catalog)[0].text).toBe('Todos los temas. Sin usar');
    expect(flipped({ ...own, blocked: true }, NOW, catalog)).toMatchObject({ blocked: false, allTopics: true, topics: [] });
    expect(flipped({ ...own, allTopics: false, blocked: true }, NOW, catalog)).toBeNull();
    expect(flipped(own, NOW, catalog)).toMatchObject({ blocked: true, topics: own.topics });
  });
  it('unblocks in one step only when something stays open', () => {
    expect(flipped(permission({ blocked: true, topics: [], endsAt: null }), NOW)).toBeNull();
    expect(flipped(permission({ blocked: true, allTopics: true, topics: [], endsAt: null }), NOW)).toMatchObject({ blocked: false, allTopics: true });
    expect(flipped({ ...closed, allTopics: true }, NOW)).toMatchObject({ to: null, blocked: false, allTopics: false, topics: [], endsAt: null });
    expect(flipped(permission(), NOW)).toEqual({ ...changeOf(permission()), blocked: true });
  });
});

describe('form', () => {
  it('names every field that is missing', () => {
    const result = readForm({ from: '', to: '', allTopics: false, topics: [], company: '', perDay: '0', until: '' }, null, data([]), NOW);
    expect('errors' in result && Object.keys(result.errors).sort()).toEqual(['from', 'perDay', 'to', 'topics']);
  });
  it('a new permission starts with the limit of the mode, and an old one keeps its own', () => {
    expect(formOf(null, topics, NOW).perDay).toBe('20');
    expect(formOf(null, topics, NOW, '', true).perDay).toBe('1000');
    expect(formOf(permission(), topics, NOW, '', true).perDay).toBe('20');
  });
  it('asks for the company only when a topic uses one', () => {
    const form = { ...formOf(null, topics, NOW, 'b'), to: 'c', allTopics: false, topics: ['sales'] };
    expect(readForm(form, null, data([]), NOW)).toEqual({ errors: { company: 'Elija la empresa.' } });
    expect(readForm({ ...form, company: 'X' }, null, data([]), NOW)).toMatchObject({ change: { from: 'b', to: 'c', allTopics: false, topics: [{ topic: 'sales', companies: ['X'] }], maxPerDay: 20 } });
    expect(readForm({ ...form, topics: ['cases'] }, null, data([]), NOW)).toMatchObject({ change: { topics: [{ topic: 'cases', companies: null }] } });
  });
  it('keeps the companies of each topic, and refuses a pair that exists', () => {
    const mixed = permission({ topics: [{ topic: 'sales', companies: ['X'] }, { topic: 'stock', companies: ['Y'] }] });
    const form = formOf(mixed, topics, NOW);
    expect(form.company).toBe('keep');
    expect(readForm(form, mixed, data([mixed]), NOW)).toMatchObject({ change: { topics: mixed.topics } });
    expect(readForm(form, null, data([mixed]), NOW)).toMatchObject({ errors: { to: expect.stringContaining('ya existe') } });
  });
  it('all topics need neither topics nor a date', () => {
    expect(readForm({ from: 'a', to: 'b', allTopics: true, topics: [], company: '', perDay: '50', until: '' }, null, data([]), NOW)).toEqual({ change: { from: 'a', to: 'b', blocked: false, allTopics: true, topics: [], maxPerDay: 50, endsAt: null } });
  });
});

describe('questions and reports', () => {
  it('says when the operator was told and when a person saw the report', () => {
    const at = '2026-12-30T15:00:00Z';
    expect(toldText(report(1, at, { told: 0 }), NOW)).toBe('Todavía sin avisar al operador.');
    expect(toldText(report(1, at), NOW)).toBe('Avisado al operador.');
    expect(toldText(report(1, at, { toldAt: '2026-12-30T15:41:00Z' }), NOW)).toBe('Avisado al operador, 10:41.');
    expect(toldText(report(1, at, { told: 2, toldAt: '2026-12-30T15:41:00Z', seenAt: '2026-12-30T15:52:00Z' }), NOW)).toBe('Avisado a 2 operadores, 10:41. Visto, 10:52.');
  });
  const list: Exchange[] = timeline([question(2, '2026-12-30T15:00:00Z'), question(1, '2026-12-28T15:00:00Z', { status: 'refused', result: 'personal-data' })], [report(1, '2026-12-29T15:00:00Z', { urgent: true })], { questions: false, reports: false });
  it('mixes both by date and names them differently', () => {
    expect(list.map(exchangeTitle)).toEqual(['A preguntó a B', 'B reportó a A', 'A preguntó a B']);
    expect(exchangeNotes(list[1]).map((n) => n.text)).toEqual(['Reporte.', 'Urgente.', 'Casos']);
    expect(exchangeGroups(list, all, NOW).map((g) => g.title)).toEqual(['Hoy', 'Ayer', '28 de diciembre']);
  });
  it('puts the text first when the reader has it, and changes nothing when there is none', () => {
    const label = (code: string) => `Empresa ${code}`;
    const at = '2026-12-30T15:00:00Z';
    const [asked, refused, told] = [timeline([question(2, at)], [], { questions: false, reports: false })[0], list[2], list[1]];
    for (const e of [asked, refused, told]) expect(exchangeRow(e, label)).toEqual({ title: exchangeTitle(e), notes: exchangeNotes(e), about: null });
    expect(exchangeRow({ ...asked, company: 'X', excerpt: { text: 'How many?', answer: 'Three.' } }, label)).toEqual({ title: 'How many?', notes: [{ text: 'Three.' }], about: `A → B. ${asked.topicLabel}. Empresa X` });
    expect(exchangeRow({ ...refused, company: null, excerpt: { text: 'How many?', answer: null } }, label).notes).toEqual(exchangeNotes(refused).slice(0, -1));
    expect(exchangeRow({ ...told, company: null, excerpt: { text: 'Three lots.', answer: null } }, label)).toEqual({ title: 'Three lots.', notes: [{ text: 'Reporte.' }, { text: 'Urgente.', tone: exchangeNotes(told)[1].tone }], about: 'B → A. Casos' });
  });
  it('filters by kind, result and pair', () => {
    const ids = (filter: object) => exchangeGroups(list, { ...all, ...filter }, NOW).flatMap((g) => g.items.map((e) => `${e.kind}${e.id}`));
    expect(ids({ kind: 'report' })).toEqual(['report1']);
    expect(ids({ result: 'refused' })).toEqual(['question1']);
    expect(ids({ pair: { from: 'b', to: 'a' } })).toEqual(['report1']);
    expect(ids({ search: 'ventas' })).toEqual(['question2', 'question1']);
  });
  it('an agent without a connection has its own filter, also when only the company is missing', () => {
    const away = (['no-connection', 'no-company-connection', 'topic'] as const).map((result, i) => ({ kind: 'question' as const, ...question(i, '2026-12-30T15:00:00Z', { status: 'refused', result }) }));
    expect(exchangeGroups(away, { ...all, result: 'no-connection' }, NOW).flatMap((g) => g.items.map((e) => e.id))).toEqual([0, 1]);
    for (const e of away.slice(0, 2)) expect(exchangeNotes(e)[0]).toEqual({ text: 'Sin conexión.', tone: 'late' });
  });
  it('hides the part where the other list may still have rows', () => {
    expect(timeline([question(9, '2026-12-30T15:00:00Z')], [report(1, '2026-12-29T15:00:00Z')], { questions: true, reports: false }).map((e) => e.id)).toEqual([9]);
    expect(addPage([{ id: 3 }, { id: 2 }], [{ id: 2 }, { id: 1 }])).toEqual([{ id: 3 }, { id: 2 }, { id: 1 }]);
  });
  it('says why there is no answer and who authorized', () => {
    expect(exchangeReason(list[2], 180)).toContain('Nadie puede autorizar');
    expect(exchangeReason(list[0], 180)).toBeNull();
    const late = (extra: object = {}) => ({ kind: 'question' as const, ...question(3, '2026-12-30T15:00:00Z', { status: 'expired', result: 'timeout', route: 'direct', ...extra }) });
    expect(exchangeReason(late(), 180)).toContain('no respondió en 3 minutos');
    expect(exchangeReason(late(), 60)).toContain('en 1 minuto.');
    expect(exchangeReason(late(), 90)).toContain('en 90 segundos');
    expect(exchangeReason(late({ route: 'card' }), 180)).toContain('no respondió a tiempo');
    expect(exchangeReason(late({ status: 'refused', result: 'not-connected' }), 180)).toContain('todavía no está conectado a esta función');
    expect(exchangeReason(late({ status: 'refused', result: 'topic-missing' }), 180)).toBe('A no tiene permiso para preguntar a B sobre ese tema.');
    expect(exchangeReason(late({ status: 'refused', result: 'company-missing' }), 180)).toContain('sobre ese tema en esa empresa.');
    expect(exchangeReason(late({ status: 'refused', result: 'stopped' }), 180)).toBe('B está apagado. La pregunta no se contestó.');
    const away = late({ status: 'refused', result: 'no-connection' });
    expect(exchangeReason(away, 180)).toBe('No tiene conexión a ese tema.');
    expect(exchangeReason(away, 180)).not.toContain('permiso');
    expect(exchangeReason(late({ status: 'refused', result: 'no-company-connection' }), 180)).toBe('No tiene conexión a ese tema en esa empresa.');
    // The agent that answers reports its own limit. An asker over its limit never gets a question stored.
    expect(exchangeReason(late({ status: 'refused', result: 'limit' }), 180)).toBe('B llegó a su límite de hoy.');
    expect(authorizedBy(question(1, '2026-12-30T15:00:00Z', { decision: 'once', decidedBy: 'Op', decidedAt: '2026-12-30T16:09:00Z' }))).toBe('Op. Responder esta vez. 30 de diciembre, 11:09');
  });
  it('says who authorized an answer only when a person did', () => {
    const asked = question(1, '2026-12-30T15:00:00Z');
    const before = '2026-12-29T15:00:00Z';
    const after = '2026-12-30T15:30:00Z';
    const wide = { allTopics: true, topics: [], endsAt: null, maxPerDay: 1000 };
    const either = 'Un permiso de esta página o la regla abierta por defecto';
    expect(allowedBy({ ...asked, decision: 'once', decidedBy: 'Op' }, [], true)).toEqual(['Autorizó', 'Op. Responder esta vez']);
    expect(allowedBy(asked, [], true)).toEqual(['Permiso', 'Abierto por defecto']);
    expect(allowedBy(asked, [permission({ to: 'c' }), closed], true)).toEqual(['Permiso', 'Abierto por defecto']);
    expect(allowedBy(asked, [permission({ ...wide, changedAt: before })], true)).toEqual(['Permiso', 'Abierto por defecto']);
    expect(allowedBy(asked, [permission({ changedAt: before })], true)).toEqual(['Permiso', 'Un permiso de esta página']);
    expect(allowedBy(asked, [permission({ changedAt: after })], true)).toEqual(['Permiso', either]);
    expect(allowedBy(asked, [permission({ changedAt: before })])).toEqual(['Permiso', 'Un permiso de esta página']);
    expect(allowedBy(asked, [])).toEqual(['Permiso', either]);
    expect(allowedBy({ ...asked, route: 'none' }, [], true)).toBeNull();
  });
  it('the form does not show as closed a topic that is open', () => {
    const catalog = [...topics, { id: 'notes', label: 'Notas', byCompany: false, explicit: true }];
    const ids = (form: object, openByDefault: boolean) => formTopics({ ...formOf(null, catalog, NOW), ...form }, catalog, openByDefault).map((t) => t.id);
    expect(ids({ allTopics: true, until: '' }, true)).toEqual([]);
    expect(ids({ allTopics: true, until: '', topics: ['notes'] }, true)).toEqual(['notes']);
    expect(ids({ allTopics: true, until: '2027-01-20' }, true)).toEqual(['notes']);
    expect(ids({ allTopics: true, until: '' }, false)).toEqual(['notes']);
    expect(ids({ allTopics: false, until: '' }, true)).toEqual(['sales', 'stock', 'cases', 'notes']);
  });
  it('shows a card only in the chat of the agent that must answer', () => {
    const card = { id: 1, to: 'B' } as TalkCardDto;
    expect(cardsFor([card], 'b')).toEqual([card]);
    expect(cardsFor([card], 'a')).toEqual([]);
    expect(cardsFor(undefined, 'a')).toEqual([]);
  });
});
