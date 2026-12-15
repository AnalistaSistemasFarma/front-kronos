import { describe, expect, it } from 'vitest';
import {
  buildMachinesView,
  computeCapacity,
  MachinesValidationError,
  parseMachinesPayload,
  percentile,
  tcpLimitDate,
  type MachineSnapshot,
} from '../machines';

const GB = 1024 ** 3;
const MB = 1024 ** 2;

function machine(over: Partial<MachineSnapshot> & { code: string }): Record<string, unknown> {
  return {
    label: over.code,
    reachable: true,
    model: 'Mac16,10',
    chip: 'Apple M4',
    cpuCores: 10,
    memTotalBytes: 24 * GB,
    memUsedBytes: 12 * GB,
    swapUsedBytes: 0,
    load5: 2,
    diskFreeBytes: 200 * GB,
    osVersion: '26.5',
    bootAt: '2026-11-01T00:00:00Z',
    bridges: 4,
    agents: [],
    ...over,
  };
}

describe('parseMachinesPayload', () => {
  it('rejects bodies without machines', () => {
    expect(() => parseMachinesPayload({})).toThrow(MachinesValidationError);
    expect(() => parseMachinesPayload({ machines: [] })).toThrow(MachinesValidationError);
    expect(() => parseMachinesPayload([])).toThrow(MachinesValidationError);
  });

  it('rejects duplicated machines', () => {
    expect(() => parseMachinesPayload({ machines: [machine({ code: 'a' }), machine({ code: 'a' })] })).toThrow(
      /Duplicated/
    );
  });

  it('keeps only safe fields and drops invalid agents', () => {
    const p = parseMachinesPayload({
      collector: { host: 'PCEDTEC008', version: '1.0.0' },
      sampledAt: '2026-11-30T21:00:00Z',
      machines: [
        {
          ...machine({ code: 'Pedro' }),
          secret: 'sk-ant-should-not-pass',
          agents: [
            { code: 'troy', runtime: 'claude-code', online: true, rssBytes: 500 * MB, tokenGroup: 'a4b5feee3af9' },
            { code: 'troy', runtime: 'claude-code', online: true, rssBytes: 1 },
            { code: 'bad name;drop', runtime: 'claude-code', online: true, rssBytes: 1 },
            { code: 'x', runtime: 'docker', online: true, rssBytes: 1 },
            { code: 'scout', runtime: 'openclaw', online: false, rssBytes: -5, tokenGroup: 'sk-ant-api03-xxxxxxxx' },
          ],
        },
      ],
    });
    expect(p.collectorHost).toBe('PCEDTEC008');
    expect(p.sampledAt).toBe('2026-11-30T21:00:00.000Z');
    const m = p.machines[0];
    expect(m.code).toBe('pedro');
    expect(m).not.toHaveProperty('secret');
    expect(m.agents.map((a) => a.code)).toEqual(['troy', 'scout']);
    expect(m.agents[0].tokenGroup).toBe('a4b5feee3af9');
    expect(m.agents[1]).toMatchObject({ online: false, rssBytes: 0, tokenGroup: null });
  });

  it('clamps used memory to the total', () => {
    const p = parseMachinesPayload({ machines: [machine({ code: 'a', memTotalBytes: 16 * GB, memUsedBytes: 20 * GB })] });
    expect(p.machines[0].memUsedBytes).toBe(16 * GB);
  });
});

describe('percentile', () => {
  it('uses nearest rank and handles empty lists', () => {
    expect(percentile([], 0.95)).toBe(0);
    expect(percentile([5, 1, 3], 0.5)).toBe(3);
    expect(percentile([1, 2, 3, 4, 5, 6, 7, 8, 9, 100], 0.95)).toBe(100);
  });
});

describe('tcpLimitDate', () => {
  it('only applies to macOS 26.3', () => {
    expect(tcpLimitDate('26.5', '2026-11-21T00:00:00Z')).toBeNull();
    expect(tcpLimitDate('26.3', null)).toBeNull();
    expect(tcpLimitDate('26.3.1', '2026-11-21T00:00:00Z')?.toISOString().slice(0, 10)).toBe('2027-01-09');
  });
});

describe('computeCapacity', () => {
  const cc = (code: string, mb: number, token: string | null = null) => ({
    code,
    runtime: 'claude-code' as const,
    online: true,
    rssBytes: mb * MB,
    tokenGroup: token,
  });
  const oc = (code: string, mb: number, online = true) => ({
    code,
    runtime: 'openclaw' as const,
    online,
    rssBytes: mb * MB,
    tokenGroup: null,
  });

  it('keeps 25 % of RAM free and uses the p95 cost per runtime', () => {
    const { machines } = parseMachinesPayload({
      machines: [
        // 24 GB, 12 GB used -> 6 GB headroom; CC p95 = 1000 MB -> 6 more
        machine({ code: 'roomy', agents: [cc('a', 500, 'aaaaaaaaaaaa'), cc('b', 1000, 'aaaaaaaaaaaa')] }),
        // 24 GB, 19 GB used -> over the limit
        machine({ code: 'full', memUsedBytes: 19 * GB, swapUsedBytes: 5 * GB, agents: [cc('c', 600)] }),
        // openclaw on its own gateway: 400 MB per agent here
        machine({ code: 'oc', memUsedBytes: 16 * GB, agents: [oc('x', 400), oc('y', 400), oc('z', 0, false)] }),
      ],
    });
    const cap = computeCapacity(machines, new Date('2026-11-30T21:00:00Z'));
    expect(cap.costs['claude-code'].p95Bytes).toBe(1000 * MB);
    const by = Object.fromEntries(cap.machines.map((m) => [m.code, m]));
    expect(by.roomy.fitClaudeCode).toBe(6);
    expect(by.roomy.status).toBe('ok');
    expect(by.full.fitClaudeCode).toBe(0);
    expect(by.full.status).toBe('full');
    expect(by.full.warnings).toContain('Usa memoria de intercambio (swap)');
    expect(by.oc.openclawCostBytes).toBe(400 * MB);
    expect(by.oc.fitOpenclaw).toBe(5); // 2 GB / 400 MB
    expect(by.oc.warnings).toContain('1 agente(s) fuera de línea');
    expect(cap.totals).toMatchObject({ machines: 3, agents: 6, online: 5, claudeCode: 3, openclaw: 3 });
    expect(cap.sharedTokens).toEqual([{ tokenGroup: 'aaaaaaaaaaaa', agents: ['a', 'b'] }]);
  });

  it('gives no room when the CPU load reaches the cores', () => {
    const { machines } = parseMachinesPayload({ machines: [machine({ code: 'busy', load5: 12, agents: [cc('a', 500)] })] });
    const cap = computeCapacity(machines);
    expect(cap.machines[0]).toMatchObject({ cpuOk: false, fitClaudeCode: 0, status: 'full' });
  });

  it('marks unreachable machines and warns about macOS 26.3 uptime', () => {
    const { machines } = parseMachinesPayload({
      machines: [
        { code: 'gone', label: 'gone', reachable: false, error: 'timeout', agents: [] },
        machine({ code: 'old', osVersion: '26.3', bootAt: '2026-10-01T00:00:00Z' }),
      ],
    });
    const cap = computeCapacity(machines, new Date('2026-11-30T00:00:00Z'));
    expect(cap.machines[0]).toMatchObject({ status: 'unreachable', fitClaudeCode: 0, warnings: ['timeout'] });
    expect(cap.machines[1].warnings).toContain('macOS 26.3: pasó los 49,7 días, reiniciar ya');
    expect(cap.machines[1].tcpLimitAt).not.toBeNull();
  });
});

describe('buildMachinesView', () => {
  it('skips invalid rows, flags stale machines and sorts by agent count', () => {
    const now = new Date('2026-11-30T21:00:00Z');
    const view = buildMachinesView(
      [
        { sampledAt: new Date('2026-11-30T20:55:00Z'), payload: JSON.stringify(machine({ code: 'one' })) },
        {
          sampledAt: new Date('2026-11-30T19:00:00Z'),
          payload: JSON.stringify(
            machine({
              code: 'two',
              agents: [{ code: 'a', runtime: 'openclaw', online: true, rssBytes: 1, tokenGroup: null }],
            })
          ),
        },
        { sampledAt: new Date('2026-11-30T20:59:00Z'), payload: '{not json' },
      ],
      now
    );
    expect(view.machines.map((m) => m.code)).toEqual(['two', 'one']);
    expect(view.machines[0].stale).toBe(true);
    expect(view.machines[1].stale).toBe(false);
    expect(view.sampledAt).toBe('2026-11-30T20:55:00.000Z');
    expect(view.capacity.totals.machines).toBe(2);
  });
});
