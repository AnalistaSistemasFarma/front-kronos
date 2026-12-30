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
    'Necesito que Boss sepa que ya salió', 'Quiero que Boss se entere hoy', 'Dígale a B.O.S.S. que ya salió', 'Repórtele a B. O. S. S.', 'No olvide avisarle a Boss', 'Sin falta infórmele a Boss',
    'Dígale a Boss que no le informe al cliente', 'No le diga a Ana, dígale a Boss', 'Repórtele a Boss que nunca llegó el lote', 'No está listo, por favor avísele a Boss', 'Llegó tarde. Cuéntele a Boss',
    'Repórtele a Boss, menos a Ana', 'Avísele a Boss, pero no a Ana', 'Avísele a todos, excepto a Ana. Dígale también a Boss', 'Al menos avísele a Boss', 'Más o menos a las 3 avísele a Boss', 'Avísele a Boss pero dígale que no venga',
  ])('accepts: %s', (text) => expect(asksForReport(text, boss)).toBe(true));
  it.each([
    '¿Qué información tiene Boss?', '¿Te puedes comunicar con Boss?', '¿Qué reportó Boss ayer?', 'Muéstreme el reporte de Boss', 'Infórmeme qué dijo Boss',
    'La cuenta contable de Boss está disponible', 'No le reporte a Boss', 'No le diga a Boss todavía', 'Sí, envíelo', 'Repórtele que ya llegó', 'Repórtele a Bossanova que ya llegó',
    'Nunca le reporte a Boss', 'No debe reportarle esto a Boss', 'Prohibido informarle a Boss', 'No quiero que le diga a Boss', 'No quiero, por ningún motivo, que le diga a Boss', 'Jamás le cuente esto a Boss',
    'Tampoco le avise a Boss', 'Hágalo sin avisarle a Boss', 'No quiero que Boss se entere', 'Necesito que Boss no se entere', 'Dígale a Ana que nunca le reporte a Boss', 'No le diga a Boss; dígale a Ana', 'Boss no debe saber esto. Repórtele a Ana',
    'Que nadie le informe a Boss', 'Evite decirle a Boss', 'En vez de decirle a Boss, espere', '¿Boss ya sabe?',
    'Avísele a todos menos a Boss', 'Avísele a todos, menos a Boss', 'Infórmele a todos excepto a Boss', 'Infórmele a todos, excepto Boss', 'Avísele a todos salvo al agente Boss', 'Repórtele a Ana, pero no a Boss', 'Repórtele a Ana pero no a Boss',
    'Por ningún motivo le avise a Boss', 'Avísele a Ana, por ningún motivo a Boss', 'Bajo ninguna circunstancia le diga a Boss', 'Avísele a Ana y no a Boss', 'Avísele a Ana pero Boss no debe saber', 'Dígale a Ana, ni a Boss ni a otro',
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
