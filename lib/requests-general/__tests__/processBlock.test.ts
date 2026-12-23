import { describe, expect, it } from 'vitest';
import {
  formatBlockDate,
  isBlockLive,
  isProcessBlockedError,
  parseBogotaDateTime,
  ProcessBlockedError,
  processBlockedBody,
  processBlockMessage,
  toBlockView,
  toBogotaInput,
  upcomingBlockMessage,
  validateBlockInput,
} from '../processBlock';

const now = new Date('2026-12-23T12:00:00Z'); // 07:00 in Bogotá
const input = (extra: Record<string, unknown> = {}) => ({ processIds: [10, 250], reason: 'Cierre', endsAt: '2027-01-12T00:00', ...extra });

describe('temporary block · dates in Bogotá time', () => {
  it('reads the wall clock of Colombia whatever the time zone of the server', () => {
    expect(parseBogotaDateTime('2026-12-24T00:00')?.toISOString()).toBe('2026-12-24T05:00:00.000Z');
    expect(toBogotaInput('2026-12-24T05:00:00Z')).toBe('2026-12-24T00:00');
  });
  it('rejects impossible or incomplete dates', () => {
    for (const bad of ['2026-02-30T10:00', '2026-12-24T25:00', '2026-12-24', '', null, undefined, 'tomorrow']) expect(parseBogotaDateTime(bad)).toBeNull();
  });
  it('shows the time, except at midnight', () => {
    expect(formatBlockDate('2026-12-24T22:05:00Z')).toBe('24 de diciembre de 2026 a las 5:05 p. m.');
    expect(formatBlockDate('2026-12-24T17:00:00Z')).toBe('24 de diciembre de 2026 a las 12:00 p. m.');
    expect(formatBlockDate('2027-01-12T05:00:00Z')).toBe('12 de enero de 2027');
    expect(formatBlockDate('2027-01-12T05:30:00Z')).toBe('12 de enero de 2027 a las 12:30 a. m.');
  });
});

describe('temporary block · message', () => {
  it('reads naturally with a reason of several sentences', () => {
    expect(processBlockMessage('cierre de pagos de fin de año. El 23 de diciembre fue el último día de pagos de 2026', '2027-01-12T05:00:00Z')).toBe(
      'Este módulo está bloqueado por: cierre de pagos de fin de año. El 23 de diciembre fue el último día de pagos de 2026. Estará disponible el 12 de enero de 2027.'
    );
  });
  it('does not repeat punctuation', () => {
    expect(processBlockMessage('mantenimiento.', '2026-12-24T22:00:00Z')).toBe('Este módulo está bloqueado por: mantenimiento. Estará disponible el 24 de diciembre de 2026 a las 5:00 p. m.');
    expect(processBlockMessage('¿cierre?', '2027-01-12T05:00:00Z')).toContain('¿cierre? Estará');
  });
  it('gives advance notice of a scheduled block', () => {
    expect(upcomingBlockMessage('Cierre', '2026-12-24T05:00:00Z', '2027-01-12T05:00:00Z')).toBe(
      'A partir del 24 de diciembre de 2026 este módulo no estará disponible, hasta el 12 de enero de 2027. Motivo: Cierre.'
    );
  });
  it('the refusal is recognised by code, not by class', () => {
    const e = new ProcessBlockedError(toBlockView('Cierre', '2027-01-12T05:00:00Z'));
    expect(isProcessBlockedError(e)).toBe(true);
    expect(isProcessBlockedError({ code: 'PROCESS_BLOCKED' })).toBe(true);
    expect(isProcessBlockedError(new Error('x'))).toBe(false);
    expect(processBlockedBody(e)).toMatchObject({ error: e.message, code: 'PROCESS_BLOCKED' });
  });
});

describe('temporary block · in force', () => {
  const block = { startsAt: '2026-12-23T11:00:00Z', endsAt: '2026-12-23T13:00:00Z' };
  it('active, expired and future', () => {
    expect(isBlockLive(block, now)).toBe(true);
    expect(isBlockLive(block, new Date('2026-12-23T13:00:00Z'))).toBe(false);
    expect(isBlockLive(block, new Date('2026-12-23T10:59:59Z'))).toBe(false);
  });
});

describe('temporary block · administrator form', () => {
  it('accepts a scheduled block for several processes', () => {
    const r = validateBlockInput(input({ processIds: [250, 10, 10], startsAt: '2026-12-24T00:00' }), now);
    expect(r).toMatchObject({ value: { processIds: [10, 250], startsAt: new Date('2026-12-24T05:00:00Z'), endsAt: new Date('2027-01-12T05:00:00Z') } });
  });
  it('a start that already passed means now', () => {
    expect(validateBlockInput(input({ startsAt: '2026-12-23T06:59' }), now)).toMatchObject({ value: { startsAt: null } });
    expect(validateBlockInput(input(), now)).toMatchObject({ value: { startsAt: null } });
  });
  it('requires processes, reason and a future end after the start', () => {
    expect(validateBlockInput(null, now)).toHaveProperty('error');
    expect(validateBlockInput(input({ processIds: [] }), now)).toHaveProperty('error');
    expect(validateBlockInput(input({ processIds: ['x'] }), now)).toHaveProperty('error');
    expect(validateBlockInput(input({ reason: '  \n ' }), now)).toHaveProperty('error');
    expect(validateBlockInput(input({ reason: 'a'.repeat(301) }), now)).toHaveProperty('error');
    expect(validateBlockInput(input({ endsAt: '' }), now)).toHaveProperty('error');
    expect(validateBlockInput(input({ endsAt: '2026-12-23T07:00' }), now)).toHaveProperty('error');
    expect(validateBlockInput(input({ startsAt: '2027-01-12T00:00' }), now)).toHaveProperty('error');
    expect(validateBlockInput(input({ startsAt: 'later' }), now)).toHaveProperty('error');
  });
  it('keeps the reason as plain text in one line', () => {
    expect(validateBlockInput(input({ reason: ' <b>Cierre</b>\n de  mes ' }), now)).toMatchObject({ value: { reason: '<b>Cierre</b> de mes' } });
  });
});
