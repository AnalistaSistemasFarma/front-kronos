import { describe, expect, it } from 'vitest';
import { machineOfKey, parseIngestKeys, parsePayload } from '../ingest';
import { estimatedUsd, pointsOf } from '../prices';
import { buildReport, evaluateAgentAlerts, projectWeek, rangeWindow, resolveAccounts, type ReportInput, type TokenRow } from '../report';

const NOW = new Date('2026-12-23T15:20:00Z');
const KEY_A = 'a'.repeat(40);
const KEY_B = 'b'.repeat(40);
const counts = { input: 0, cacheRead: 0, cacheWrite5m: 0, cacheWrite1h: 0, output: 0 };

describe('prices', () => {
  it('weights every token type with the price of its model', () => {
    expect(pointsOf('claude-opus-5-6', { ...counts, input: 1e6 })).toBe(1);
    expect(pointsOf('claude-opus-5-6[1m]', { ...counts, output: 1e6 })).toBe(5);
    expect(pointsOf('claude-opus-5-6', { ...counts, cacheRead: 1e6 })).toBeCloseTo(0.05);
    expect(pointsOf('claude-opus-5-6', { ...counts, cacheWrite1h: 1e6 })).toBe(2);
    expect(estimatedUsd('claude-haiku-4-5-20251001', { ...counts, input: 1e6 })).toBe(1);
  });
  it('has no price for models of other vendors', () => {
    expect(estimatedUsd('gpt-6.1', { ...counts, input: 1e6 })).toBeNull();
    expect(pointsOf('gpt-6.1', { ...counts, input: 1e6 })).toBe(0);
  });
});

describe('ingest', () => {
  const at = NOW.getTime() / 1000;
  const sample = { at, agent: 'horus', platform: 'claude-code', kind: 'agent', online: true, memBytes: 10, cpuPct: null, processes: 3, account: '51de66cc7ed6' };
  const usage = { hour: at, agent: 'horus', platform: 'claude-code', mode: 'bridge', model: 'claude-opus-5-6', account: '', input: 1, cacheRead: 2, cacheWrite5m: 3, cacheWrite1h: 4, output: 5, requests: 1, turns: 0 };

  it('ties each key to its machine and ignores short keys', () => {
    const keys = parseIngestKeys(`horus:${KEY_A}, cosmo:${KEY_B},lisa:short`);
    expect([...keys.keys()]).toEqual(['horus', 'cosmo']);
    expect(machineOfKey(KEY_B, keys)).toBe('cosmo');
    expect(machineOfKey('nope', keys)).toBeNull();
    expect(machineOfKey(KEY_A, parseIngestKeys(undefined))).toBeNull();
    expect(parsePayload({ machine: 'cosmo' }, 'horus').ok).toBe(false);
  });
  it('keeps valid rows, drops bad ones and never keeps unknown fields', () => {
    const r = parsePayload(
      { machine: 'horus', version: '1.0.0', samples: [{ ...sample, prompt: 'secret text' }, { ...sample, agent: 'Bad Name' }], usage: [usage, { ...usage, input: 9 }, { ...usage, mode: 'x' }, { ...usage, output: -1 }] },
      'horus',
      NOW.getTime()
    );
    if (!r.ok) throw new Error(r.error);
    expect(r.payload.samples).toHaveLength(1);
    expect(JSON.stringify(r.payload)).not.toContain('secret');
    expect(r.payload.usage).toHaveLength(1);
    expect(r.payload.usage[0]).toMatchObject({ input: 9, hourAt: '2026-12-23T15:00:00.000Z' });
    expect(r.payload.dropped).toBe(3);
  });
  it('refuses timestamps outside the backfill window', () => {
    const r = parsePayload({ machine: 'horus', samples: [{ ...sample, at: at - 40 * 86400 }, { ...sample, at: at + 86400 }] }, 'horus', NOW.getTime());
    expect(r.ok && r.payload.samples).toEqual([]);
  });
});

describe('report', () => {
  const token = (over: Partial<TokenRow>): TokenRow => ({
    bucket: '2026-12-23T15:00:00Z', machine: 'horus', agent: 'horus', platform: 'claude-code', mode: 'interactive', model: 'claude-opus-5-6',
    accountHash: '51de66cc7ed6', ...counts, requests: 1, turns: 0, ...over,
  });
  const machine = { machine: 'horus', platform: 'claude-code' as const, isShared: false, isOnline: true, memBytes: 100, sharedMemBytes: 0, cpuPct: 1, sharedCpuPct: 0, processes: 2, accountHash: null };
  const quota = (agent: string, weekPct: number, weekResetAt = '2026-12-23T22:00:00.000Z') => ({ agent, weekPct, weekResetAt, fiveHourPct: 40, fiveHourResetAt: null, measuredAt: '2026-12-23T15:00:00.000Z' });
  const input = (over: Partial<ReportInput>): ReportInput => ({
    now: NOW, buckets: rangeWindow('24h', NOW).buckets, tokens: [], hasPrevious: true, machines: [], memory: [], realUse: [],
    agents: [{ code: 'horus', name: 'Orus' }, { code: 'duo', name: 'Duo' }], quotas: [], licenses: new Map([['51de66cc7ed6', 'L01']]), collectors: [], ...over,
  });

  it('builds 24 hourly buckets or Colombia days', () => {
    const day = rangeWindow('24h', NOW);
    expect(day.buckets).toHaveLength(24);
    expect(day.buckets[23]).toBe('2026-12-23T15:00:00Z');
    const week = rangeWindow('7d', new Date('2026-12-24T03:00:00Z'));
    expect(week.buckets[6]).toBe('2026-12-23');
    expect(week.from.toISOString()).toBe('2026-12-17T05:00:00.000Z');
  });
  it('adds the current period, compares with the previous one and splits by mode', () => {
    const r = buildReport(input({
      tokens: [token({ input: 2e6 }), token({ mode: 'subagent', output: 1e6 }), token({ bucket: '2026-12-21T20:00:00Z', input: 1e6 })],
      realUse: [{ agent: 'horus', messages: 10, people: 3, conversations: 7 }],
    }));
    const horus = r.agents[0];
    expect(horus).toMatchObject({ name: 'Orus', points: 7, previousPoints: 1, account: 'L01', people: 3, pointsPerConversation: 1 });
    expect(horus.modes).toMatchObject({ interactive: 2, subagent: 5 });
    expect(horus.series[23]).toBe(7);
    expect(r.totals).toMatchObject({ points: 7, usd: 28, previousPoints: 1 });
  });
  it('gives an openclaw agent the account with the same weekly window', () => {
    const map = resolveAccounts(new Map([['horus', '51de66cc7ed6']]), [quota('horus', 88), quota('duo', 89), quota('troy', 16, '2026-12-24T01:00:00.000Z')], new Map([['51de66cc7ed6', 'L01']]));
    expect(map.get('duo')?.alias).toBe('L01');
    expect(map.get('troy')?.label).toBe('Cuenta por identificar 1');
  });
  it('marks high consumption without use and keeps the shared rows apart', () => {
    const r = buildReport(input({
      tokens: [token({ agent: 'duo', input: 3e6 }), token({ agent: 'console-horus', platform: 'other', input: 9e6 })],
      machines: [{ ...machine, agent: 'gateway-horus', platform: 'openclaw', isShared: true, memBytes: 500 }, { ...machine, agent: 'duo', sharedMemBytes: 250 }],
    }));
    expect(r.agents.find((a) => a.code === 'duo')?.isLowUse).toBe(true);
    expect(r.agents.find((a) => a.code === 'console-horus')).toMatchObject({ isShared: true, isLowUse: false });
    // The share of the gateway is not added twice.
    expect(r.totals.memBytes).toBe(600);
    expect(r.platforms.map((p) => p.platform)).toEqual(['claude-code']);
  });
  it('projects the week only after the first day of the window', () => {
    expect(projectWeek(50, '2026-12-27T03:20:00Z', NOW)).toBe(100);
    expect(projectWeek(5, '2026-12-30T12:00:00Z', NOW)).toBeNull();
  });
  it('raises account, consumption and memory alerts against the own baseline', () => {
    const r = buildReport(input({
      tokens: [token({ input: 40e6 })],
      machines: [{ ...machine, agent: 'horus', memBytes: 5 * 1024 ** 3 }],
      quotas: [quota('horus', 88)],
    }));
    const quiet = evaluateAgentAlerts(r, new Map([['horus|claude-code', { points: [30, 30, 30, 30], memBytes: [4, 4, 4].map((g) => g * 1024 ** 3) }]]));
    expect(quiet.map((w) => w.rule)).toEqual(['agent-account']);
    expect(quiet[0]).toMatchObject({ severity: 'warning', key: 'agent-account-L01-2026-12-23' });
    const loud = evaluateAgentAlerts(r, new Map([['horus|claude-code', { points: [5, 5, 5, 5], memBytes: [1, 1, 1].map((g) => g * 1024 ** 3) }]]));
    expect(loud.map((w) => w.rule)).toEqual(['agent-account', 'agent-usage', 'agent-memory']);
    // Three days are not a baseline for consumption.
    expect(evaluateAgentAlerts(r, new Map([['horus|claude-code', { points: [5, 5, 5], memBytes: [] }]]))).toHaveLength(1);
  });
});
