import { describe, expect, it } from 'vitest';
import { asksForReport, lastSummary, reportHash, reportTopicLabel, validateReport } from '../reports';

const boss = { code: 'boss', name: 'Boss' };
const good = { to: 'boss', text: 'Llegaron 3 lotes.', idConversation: 3, idMessage: 4, idempotencyKey: 'abcdefgh' };
const check = (change: object) => validateReport({ ...good, ...change }, ['RYAN'], 100);

describe('asksForReport', () => {
  it.each([
    'Comuníquese con Boss y repórtele esta novedad: llegaron 3 lotes',
    'Dígale a BOSS que el despacho salió',
    'avísale a boss que ya llegó', 'Quiero reportar a Boss una novedad', '¿Puede informarle a Boss que cerramos?',
    'Por favor notifique a Boss', 'Cuéntele a Boss que ganamos', 'pásele esta novedad a Boss', 'No espere: repórtele a Boss que ya salió',
  ])('accepts: %s', (text) => expect(asksForReport(text, boss)).toBe(true));
  it.each([
    '¿Qué información tiene Boss?', '¿Te puedes comunicar con Boss?', '¿Qué reportó Boss ayer?', 'Muéstreme el reporte de Boss', 'Infórmeme qué dijo Boss',
    'La cuenta contable de Boss está disponible', 'No le reporte a Boss', 'No le diga a Boss todavía', 'Sí, envíelo', 'Repórtele que ya llegó', 'Repórtele a Bossanova que ya llegó',
  ])('refuses: %s', (text) => expect(asksForReport(text, boss)).toBe(false));
  it('knows an agent by the first word of its name', () => {
    expect(asksForReport('Dígale a Other que ya salió', { code: 'x1', name: 'Agente Other Strands' })).toBe(true);
    expect(asksForReport('Dígale al agente que ya salió', { code: 'x1', name: 'Agente Other Strands' })).toBe(false);
  });
});

describe('validateReport', () => {
  it('fills the topic and takes urgent only as a real yes', () => {
    expect(check({ urgent: 'false' })).toEqual({ value: { to: 'boss', topic: 'other', company: null, urgent: false, text: good.text, idConversation: 3, idMessage: 4, key: 'abcdefgh' } });
    expect(check({ urgent: true, topic: 'sales', company: 'RYAN' })).toMatchObject({ value: { urgent: true, topic: 'sales', company: 'RYAN' } });
  });
  it.each([{ to: '' }, { text: ' ' }, { text: 'x'.repeat(101) }, { topic: 'none' }, { company: 'NOPE' }, { idempotencyKey: 'a b' }, { idMessage: 0 }])('refuses %o', (change) => {
    expect(check(change)).toHaveProperty('error');
  });
  it('labels a topic and gives another hash to another content', () => {
    expect([reportTopicLabel('sales'), reportTopicLabel('other')]).toEqual(['Ventas', 'Otro tema']);
    const base = { to: 'boss', topic: 'other', company: null, urgent: false, text: 'a' };
    expect(reportHash({ ...base, urgent: true })).not.toBe(reportHash(base));
  });
});

describe('lastSummary', () => {
  it.each([
    ['2030-01-10T21:59:00Z', '2030-01-09T22:00:00.000Z'], ['2030-01-10T22:00:00Z', '2030-01-10T22:00:00.000Z'], ['2030-01-11T03:00:00Z', '2030-01-10T22:00:00.000Z'],
  ])('at %s it is %s', (now, summary) => expect(lastSummary(new Date(now), 17).toISOString()).toBe(summary));
});
