import { describe, expect, it } from 'vitest';
import { isLine, MAX_CHANGES, orgVersion, validateOrg, type OrgPermission, type OrgState } from '../org-rules';

const NOW = new Date('2030-01-10T12:00:00.000Z');
const pair = (from: string, to: string | null, more: Partial<OrgPermission> = {}): OrgPermission =>
  ({ from, to, idTo: to === null ? null : 1, blocked: false, allTopics: true, topics: [], maxPerDay: 50, endsAt: null, ...more });
const state = (more: Partial<OrgState> = {}): OrgState => ({ agents: ['boss', 'a', 'b', 'c'], bosses: { a: 'boss', b: 'a' }, permissions: [pair('boss', 'a')], ...more });
const check = (body: Record<string, unknown>, more: Partial<OrgState> = {}) => validateOrg(body, state(more), ['boss'], ['RYAN'], NOW);
const line = (from: string, to: string, more: object = {}) => ({ from, to, open: true, allTopics: true, topics: [], maxPerDay: null, endsAt: null, ...more });

describe('validateOrg', () => {
  it.each([
    ['an unknown agent', { bosses: [{ agent: 'x', boss: 'a' }] }],
    ['an unknown boss', { bosses: [{ agent: 'a', boss: 'x' }] }],
    ['no boss field', { bosses: [{ agent: 'a' }] }],
    ['its own boss', { bosses: [{ agent: 'c', boss: 'c' }] }],
    ['two bosses', { bosses: [{ agent: 'c', boss: 'a' }, { agent: 'c', boss: 'b' }] }],
    ['a circle', { bosses: [{ agent: 'boss', boss: 'b' }] }],
    ['a line to an unknown agent', { lines: [line('a', 'x')] }],
    ['a line to itself', { lines: [line('a', 'a')] }],
    ['a line to a protected agent', { lines: [line('a', 'boss')] }],
    ['the same line twice', { lines: [line('a', 'b'), line('a', 'b')] }],
    ['a line without topics', { lines: [line('a', 'b', { allTopics: false })] }],
    ['an end in the past', { lines: [line('a', 'b', { endsAt: '2029-01-01T00:00:00.000Z' })] }],
    ['too many changes', { bosses: Array.from({ length: MAX_CHANGES + 1 }, () => ({ agent: 'c', boss: 'a' })) }],
  ])('refuses %s', (_name, body) => {
    expect(check(body)).toHaveProperty('error');
  });
  it('a new boss gives no line', () => {
    expect(check({ bosses: [{ agent: 'c', boss: 'boss' }] })).toEqual({ value: { bosses: [{ agent: 'c', boss: 'boss' }], lines: [] } });
  });
  it('the order of the changes does not matter: two agents can change places', () => {
    expect(check({ bosses: [{ agent: 'a', boss: 'b' }, { agent: 'b', boss: 'boss' }] })).toHaveProperty('value');
  });
  it('a new line gets the usual limit, and a line that comes back keeps the limit that it had', () => {
    expect(check({ lines: [line('a', 'b')] })).toMatchObject({ value: { lines: [{ next: { maxPerDay: 20, blocked: false } }] } });
    expect(check({ lines: [line('boss', 'a', { unblock: true })] }, { permissions: [pair('boss', 'a', { blocked: true })] })).toMatchObject({ value: { lines: [{ next: { maxPerDay: 50, blocked: false } }] } });
  });
  it('opens a blocked line only with its own confirmation', () => {
    const blocked = { permissions: [pair('boss', 'a', { blocked: true })] };
    for (const more of [{}, { unblock: 'yes' }]) expect(check({ lines: [line('boss', 'a', more)] }, blocked)).toEqual({ error: 'Esta línea está bloqueada. Confirme que quiere quitar el bloqueo.' });
  });
  it('names the agent that the chart does not show when it closes the circle', () => {
    const hidden = { bosses: { off: 'a', b: 'off' }, hidden: { off: 'Old Agent' } };
    expect(check({ bosses: [{ agent: 'a', boss: 'b' }] }, hidden)).toEqual({ error: expect.stringContaining('Old Agent, que no se ve en el organigrama') });
    expect(check({ bosses: [{ agent: 'boss', boss: 'b' }] })).toEqual({ error: 'Un agente no puede quedar a cargo de alguien de su propio equipo.' });
  });
  it('opens only the direction of the request', () => {
    expect(check({ lines: [line('a', 'b')] })).toMatchObject({ value: { lines: [{ from: 'a', to: 'b' }] } });
  });
  it('closes a line with a block, also to an agent that is now protected', () => {
    expect(check({ lines: [{ from: 'a', to: 'boss', open: false }] }, { permissions: [pair('a', 'boss')] }))
      .toMatchObject({ value: { lines: [{ from: 'a', to: 'boss', next: { blocked: true, maxPerDay: 50 } }] } });
    // Anything but an exact true closes.
    expect(check({ lines: [{ ...line('boss', 'a'), open: 'yes' }] })).toMatchObject({ value: { lines: [{ next: { blocked: true } }] } });
  });
  it('writes nothing for what did not change', () => {
    expect(check({ bosses: [{ agent: 'a', boss: 'boss' }, { agent: 'c', boss: null }], lines: [line('boss', 'a'), { from: 'b', to: 'c', open: false }] }))
      .toEqual({ value: { bosses: [], lines: [] } });
  });
});

describe('state', () => {
  it('a line is an open row of one pair', () => {
    expect(isLine(pair('a', 'b'), NOW)).toBe(true);
    expect(isLine(pair('a', null), NOW)).toBe(false);
    expect(isLine(pair('a', 'b', { blocked: true }), NOW)).toBe(false);
    expect(isLine(pair('a', 'b', { endsAt: NOW.toISOString() }), NOW)).toBe(false);
  });
  it('the version does not depend on the order and changes with every rule', () => {
    const [one, two] = [pair('a', 'b'), pair('b', 'c')];
    const version = orgVersion({ bosses: { a: 'x', b: 'y' }, permissions: [one, two] });
    expect(orgVersion({ bosses: { b: 'y', a: 'x' }, permissions: [two, one] })).toBe(version);
    for (const more of [{ blocked: true }, { allTopics: false }, { maxPerDay: 1 }, { endsAt: '2031-01-01T00:00:00.000Z' }]) {
      expect(orgVersion({ bosses: { a: 'x', b: 'y' }, permissions: [{ ...one, ...more }, two] })).not.toBe(version);
    }
    expect(orgVersion({ bosses: { a: 'x' }, permissions: [one, two] })).not.toBe(version);
  });
});

describe('open by default', () => {
  const close = { lines: [{ from: 'a', to: 'b', open: false }] };
  it('closing a pair without a row stores a block', () => {
    expect(check(close, { openByDefault: true })).toEqual({ value: { bosses: [], lines: [{ from: 'a', to: 'b', next: { blocked: true, allTopics: true, topics: [], maxPerDay: 1000, endsAt: null } }] } });
  });
  it('a new line gets the highest limit, and a line that comes back keeps the limit that it had', () => {
    expect(check({ lines: [line('a', 'b')] }, { openByDefault: true })).toMatchObject({ value: { lines: [{ next: { maxPerDay: 1000 } }] } });
    expect(check({ lines: [line('boss', 'a', { unblock: true })] }, { openByDefault: true, permissions: [pair('boss', 'a', { blocked: true, maxPerDay: 20 })] })).toMatchObject({ value: { lines: [{ next: { maxPerDay: 20 } }] } });
  });
  it('writes nothing for that pair when the communication is closed by default', () => {
    expect(check(close)).toEqual({ value: { bosses: [], lines: [] } });
  });
});
