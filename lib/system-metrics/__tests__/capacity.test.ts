import { describe, expect, it } from 'vitest';
import {
  buildCapacityReport,
  buildHeadBlockers,
  daysToLimit,
  evaluateBlockerAlerts,
  isWeeklyReportDue,
  projectMonths,
  slopePerDay,
  weeklyReportKey,
  weeklyReportWarning,
  type BlockingRequestRow,
  type CapacityInput,
} from '../capacity';
import { evaluateEarlyWarnings } from '../earlyWarnings';

function req(sessionId: number, blockingSessionId: number, waitMs: number, statement = 'UPDATE chat_message SET read_at = @P1'): BlockingRequestRow {
  return {
    sessionId,
    blockingSessionId,
    status: 'suspended',
    command: 'UPDATE',
    waitType: blockingSessionId ? 'LCK_M_U' : null,
    waitMs,
    openTransactions: 1,
    loginName: 'AdminSAPSEND',
    hostName: 'SERFARMA05',
    programName: 'tiberius',
    databaseName: 'KRONOSDB',
    statement,
    sessionStart: `s${sessionId}`,
  };
}

describe('buildHeadBlockers', () => {
  it('groups a two-level chain under its head and measures the depth', () => {
    const heads = buildHeadBlockers([req(275, 0, 0), req(68, 275, 90_000), req(70, 68, 30_000), req(71, 275, 10_000)], []);
    expect(heads).toHaveLength(1);
    expect(heads[0]).toMatchObject({ sessionId: 275, blockedCount: 3, chainDepth: 2, maxWaitMs: 90_000, command: 'UPDATE' });
    expect(heads[0].sqlText).toContain('chat_message');
  });

  it('uses the sleeping session data when the head has no running request', () => {
    const heads = buildHeadBlockers(
      [req(80, 99, 5000)],
      [
        {
          sessionId: 99,
          status: 'sleeping',
          loginName: 'mechita',
          hostName: 'PC-SSMS',
          programName: 'Microsoft SQL Server Management Studio',
          databaseName: 'KRONOSDB',
          openTransactions: 1,
          lastStatement: 'BEGIN TRAN UPDATE dbo.task SET x = 1',
          sessionStart: 'z',
        },
      ],
      [{ sessionId: 99, openSec: 300, status: 'sleeping', loginName: 'mechita', hostName: 'PC-SSMS', programName: 'SSMS', databaseName: 'KRONOSDB', openTransactions: 1, lastStatement: null, sessionStart: 'z' }]
    );
    expect(heads[0]).toMatchObject({ sessionId: 99, status: 'sleeping', loginName: 'mechita', openTxSec: 300 });
  });

  it('stops on a cycle', () => {
    const heads = buildHeadBlockers([req(1, 2, 1000), req(2, 1, 1000)], []);
    expect(heads.length).toBeGreaterThan(0);
  });
});

describe('evaluateBlockerAlerts', () => {
  it('stays quiet for a short single block seen only once', () => {
    const heads = buildHeadBlockers([req(275, 0, 0), req(68, 275, 5000)], []);
    expect(evaluateBlockerAlerts({ heads, openTx: [] }, false)).toEqual([]);
  });

  it('warns when the block lasts more than 1 minute (previous probe also blocked)', () => {
    const heads = buildHeadBlockers([req(275, 0, 0), req(68, 275, 5000)], []);
    const [w] = evaluateBlockerAlerts({ heads, openTx: [] }, true);
    expect(w).toMatchObject({ rule: 'sql-head-blocker', severity: 'warning', key: 'sql-head-blocker-275-s275' });
    expect(w.happening).toContain('UPDATE chat_message');
  });

  it('is critical with more than 5 blocked or a wait above 2 minutes', () => {
    const many = [req(275, 0, 0), ...[1, 2, 3, 4, 5, 6].map((i) => req(100 + i, 275, 2000))];
    expect(evaluateBlockerAlerts({ heads: buildHeadBlockers(many, []), openTx: [] }, false)[0].severity).toBe('critical');
    const long = [req(275, 0, 0), req(68, 275, 130_000)];
    expect(evaluateBlockerAlerts({ heads: buildHeadBlockers(long, []), openTx: [] }, false)[0].severity).toBe('critical');
  });

  it('warns for a transaction open more than 60 s', () => {
    const out = evaluateBlockerAlerts(
      {
        heads: [],
        openTx: [
          { sessionId: 99, openSec: 61, status: 'sleeping', loginName: 'x', hostName: 'h', programName: 'p', databaseName: 'KRONOSDB', openTransactions: 1, lastStatement: 'BEGIN TRAN', sessionStart: 'a' },
          { sessionId: 98, openSec: 30, status: 'sleeping', loginName: 'x', hostName: 'h', programName: 'p', databaseName: 'KRONOSDB', openTransactions: 1, lastStatement: null, sessionStart: 'b' },
        ],
      },
      false
    );
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ rule: 'sql-open-tx', severity: 'warning', key: 'sql-open-tx-99-a' });
  });
});

describe('5-minute blocking rule', () => {
  it('stays quiet while the 1-minute capture is active', () => {
    const now = new Date('2026-12-04T19:10:00Z');
    const db = [{ sampledAt: '2026-12-04T19:05:00Z', blockedRequests: 12, longestWaitMs: 200_000, logUsedPct: 1 }];
    const base = { now, samples: [], db, expectedProcesses: 2 };
    expect(evaluateEarlyWarnings(base).some((w) => w.rule === 'bloqueos-sql')).toBe(true);
    expect(evaluateEarlyWarnings({ ...base, blockerCaptureActive: true }).some((w) => w.rule === 'bloqueos-sql')).toBe(false);
  });
});

describe('trends', () => {
  it('computes the slope per day and the days to a limit', () => {
    const day = 86_400_000;
    const slope = slopePerDay([0, 1, 2, 3].map((i) => ({ at: i * day, value: 100 - i * 10 })));
    expect(slope).toBeCloseTo(-10);
    expect(daysToLimit(70, slope, 0, false)).toBe(7);
    expect(daysToLimit(70, 5, 0, false)).toBeNull();
    expect(daysToLimit(50, 5, 80, true)).toBe(6);
  });

  it('projects 3 months on the fitted line', () => {
    expect(projectMonths([100, 200, 300], 3)).toEqual([400, 500, 600]);
    expect(projectMonths([100], 3)).toEqual([]);
  });
});

function input(overrides: Partial<CapacityInput> = {}): CapacityInput {
  return {
    now: new Date('2026-12-07T12:00:00Z'),
    blocking: { peakBlocked24h: 0, maxWaitMs24h: 0, minutesWithBlocking24h: 0, daily: [], probeActive: true },
    sqlCpuPeak: { avg7d: 35, daily: [] },
    pageLife: { latest: 5000, minPeak7d: 4000, daily: [] },
    topQueries: { rows: [], sampledAt: null, historyDays: 0 },
    volumes: [{ mountPoint: 'C:\\', totalMb: 1_000_000, freeMb: 500_000, daily: [] }],
    appP95Peak: { avg7d: 400, daily: [] },
    poolPending: { minutesWithQueue24h: 0, longestRunMin: 0, maxPending24h: 0 },
    host: { name: 'SERFARMA05', cpuPeak7d: 30, memPeak7d: 60, cpuDaily: [], memDaily: [] },
    growth: [{ metric: 'messages', months: [{ month: '2026-09', value: 1000 }, { month: '2026-10', value: 1500 }, { month: '2026-11', value: 2000 }, { month: '2026-12', value: 300 }] }],
    ...overrides,
  };
}

describe('buildCapacityReport', () => {
  it('is green when every indicator is under its yellow threshold', () => {
    const r = buildCapacityReport(input());
    expect(r.tone).toBe('ok');
    const growth = r.indicators.find((i) => i.key === 'growth-messages')!;
    expect(growth.value).toBe('2.000');
    expect(growth.detail).toContain('Proyección a 3 meses');
  });

  it('flags the red thresholds', () => {
    const day = (d: number) => `2026-12-0${d}`;
    const r = buildCapacityReport(
      input({
        blocking: { peakBlocked24h: 12, maxWaitMs24h: 575_800, minutesWithBlocking24h: 11, daily: [], probeActive: true },
        pageLife: { latest: 250, minPeak7d: 200, daily: [] },
        volumes: [
          { mountPoint: 'C:\\', totalMb: 1_676_000, freeMb: 6_200, daily: [1, 2, 3].map((d) => ({ day: day(d), value: 9000 - d * 1000 })) },
        ],
        appP95Peak: { avg7d: 3500, daily: [] },
        poolPending: { minutesWithQueue24h: 4, longestRunMin: 3, maxPending24h: 12 },
        host: { name: 'SERFARMA05', cpuPeak7d: 72, memPeak7d: 90, cpuDaily: [], memDaily: [] },
      })
    );
    const tone = (key: string) => r.indicators.find((i) => i.key === key)?.tone;
    expect(tone('blocked')).toBe('critical');
    expect(tone('page-life')).toBe('critical');
    expect(tone('disk-C:\\')).toBe('critical');
    expect(r.indicators.find((i) => i.key === 'disk-C:\\')?.daysToLimit).toBe(6);
    expect(tone('app-p95')).toBe('critical');
    expect(tone('pool-pending')).toBe('critical');
    expect(tone('host-cpu')).toBe('warning');
    expect(tone('host-mem')).toBe('critical');
    expect(r.tone).toBe('critical');
  });

  it('marks a new entrant and a weekly growth in the top queries', () => {
    const rows = [
      { queryHash: '0x1', statement: 'SELECT 1', executions: 10, avgLogicalReads: 100, totalLogicalReads: 1000, isNew: true, growthPct: null },
    ];
    expect(buildCapacityReport(input({ topQueries: { rows, sampledAt: null, historyDays: 8 } })).indicators.find((i) => i.key === 'top-queries')?.tone).toBe('warning');
    const grown = [{ ...rows[0], isNew: false, growthPct: 150 }];
    expect(buildCapacityReport(input({ topQueries: { rows: grown, sampledAt: null, historyDays: 8 } })).indicators.find((i) => i.key === 'top-queries')?.tone).toBe('critical');
  });
});

describe('weekly report', () => {
  it('is due on Monday 07:00 COT only', () => {
    expect(isWeeklyReportDue(new Date('2026-12-07T12:03:00Z'))).toBe(true); // Monday 07:03 COT
    expect(isWeeklyReportDue(new Date('2026-12-07T13:00:00Z'))).toBe(false); // 08:00 COT
    expect(isWeeklyReportDue(new Date('2026-12-08T12:03:00Z'))).toBe(false); // Tuesday
    expect(weeklyReportKey(new Date('2026-12-07T12:03:00Z'))).toBe('capacity-weekly-2026-12-07');
  });

  it('lists every indicator with its color', () => {
    const now = new Date('2026-12-07T12:03:00Z');
    const w = weeklyReportWarning(buildCapacityReport(input({ now, growth: [] })), now);
    expect(w.rule).toBe('capacity-weekly');
    expect(w.severity).toBe('warning');
    expect(w.title).toContain('Todos los indicadores están en verde');
    expect(w.happening).toContain('CPU de SQL Server en horas pico: 35 % (verde)');
  });
});
