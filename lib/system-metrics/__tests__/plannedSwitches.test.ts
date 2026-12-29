import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { evaluateEarlyWarnings, type WatchSample } from '../earlyWarnings';
import { readPlannedSwitches } from '../plannedSwitches';

const readWatchWindow = vi.fn();
vi.mock('../store', () => ({
  readWatchWindow,
  readRecentAlerts: vi.fn(async () => []),
  insertAlert: vi.fn(async () => undefined),
}));

const { runEarlyWarnings } = await import('../alertJob');

const NOW = new Date('2026-10-07T14:30:20Z');
const HOST = 'TESTING';
const VARIABLE = 'SYSTEM_ALERTS_PLANNED_SWITCH_FILE';

type Proc = { pid: number; from: number; to: number; host?: string };

/** One sample per minute of each process, between `from` and `to` minutes ago (both included). */
function series(procs: Proc[]): WatchSample[] {
  const newest = Math.floor(NOW.getTime() / 60_000) * 60_000;
  return procs.flatMap(({ pid, from, to, host = HOST }) =>
    Array.from({ length: from - to + 1 }, (_, i) => ({
      sampledAt: new Date(newest - (from - i) * 60_000).toISOString(),
      host,
      instance: 'single',
      pid,
      hostCpuPct: 20,
      hostMemUsedPct: 50,
      hostMemTotalMb: 20480,
      rssMb: 500,
      eventLoopP99Ms: 20,
      eventLoopMaxMs: 40,
      httpRequests: 30,
      httpErrors: 0,
      poolPending: 0,
    }))
  );
}

const ago = (minutes: number) => NOW.getTime() - minutes * 60_000;
const line = (at: number) => `${new Date(at).toISOString().slice(0, 19)}Z\n`;

const rules = (procs: Proc[], times?: number[], host = HOST) =>
  evaluateEarlyWarnings({
    now: NOW,
    samples: series(procs),
    db: [],
    expectedProcesses: 1,
    ...(times ? { plannedSwitches: { host, times } } : {}),
  })
    .map((w) => w.rule)
    .sort();

/** An installation: the new process starts 8 minutes ago and the old one stops in the same minute. */
const oneSwitch: Proc[] = [
  { pid: 100, from: 70, to: 8 },
  { pid: 200, from: 8, to: 0 },
];
/** The same, in progress: both processes run in the last complete minutes. */
const overlap: Proc[] = [
  { pid: 100, from: 70, to: 1 },
  { pid: 200, from: 2, to: 0 },
];
const twoSwitches: Proc[] = [
  { pid: 100, from: 70, to: 38 },
  { pid: 200, from: 40, to: 18 },
  { pid: 300, from: 20, to: 0 },
];

describe('early warnings and planned switches', () => {
  it('without planned switches the three rules alert as before', () => {
    for (const times of [undefined, []]) {
      expect(rules(oneSwitch, times)).toEqual(['reinicio-total']);
      expect(rules(overlap, times)).toContain('duplicados');
      expect(rules(twoSwitches, times)).toEqual(['reinicios']);
    }
  });

  it('a planned switch does not alert', () => {
    expect(rules(oneSwitch, [ago(8.5)])).toEqual([]);
    expect(rules(overlap, [ago(2.2)])).toEqual([]);
    expect(rules(twoSwitches, [ago(40.5), ago(20.5)])).toEqual([]);
  });

  it('a real restart outside the 3 minutes alerts, before or after the switch', () => {
    expect(rules(oneSwitch, [ago(12)])).toEqual(['reinicio-total']);
    expect(rules(oneSwitch, [ago(5)])).toEqual(['reinicio-total']);
  });

  it('a real restart some minutes after a planned switch alerts', () => {
    const procs: Proc[] = [
      { pid: 100, from: 70, to: 12 },
      { pid: 200, from: 14, to: 6 },
      { pid: 300, from: 5, to: 0 },
    ];
    expect(rules(procs, [ago(14.5)])).toEqual(['reinicio-total']);
  });

  it('two processes that keep running after the switch alert', () => {
    const procs: Proc[] = [
      { pid: 100, from: 70, to: 0 },
      { pid: 200, from: 8, to: 0 },
    ];
    expect(rules(procs, [ago(8.5)])).toContain('duplicados');
  });

  it('a process that restarts in a loop just after the switch alerts', () => {
    const procs: Proc[] = [
      { pid: 100, from: 70, to: 9 },
      { pid: 200, from: 8, to: 8 },
      { pid: 201, from: 7, to: 7 },
      { pid: 202, from: 6, to: 0 },
    ];
    expect(rules(procs, [ago(8.5)])).toEqual(['reinicios']);
  });

  it('the switches of one server do not hide a restart of another one', () => {
    expect(rules(oneSwitch, [ago(8.5)], 'OTHER')).toEqual(['reinicio-total']);
  });
});

describe('file of planned switches', () => {
  let dir: string;
  let file: string;
  const job = async () =>
    (
      await runEarlyWarnings(
        {} as never,
        HOST,
        { recipients: async () => [], notify: async () => undefined },
        NOW
      )
    ).active.map((w) => w.rule);

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'planned-switches-'));
    file = join(dir, 'planned');
    vi.stubEnv('SYSTEM_ALERTS_EXPECTED_PROCESSES', '1');
    vi.stubEnv(VARIABLE, file);
    readWatchWindow.mockResolvedValue({ samples: series(oneSwitch), db: [] });
  });

  afterEach(async () => {
    vi.unstubAllEnvs();
    await rm(dir, { recursive: true, force: true });
  });

  it('a recorded switch does not alert', async () => {
    await writeFile(file, line(ago(60)) + line(ago(8.5)));
    expect(await readPlannedSwitches(NOW)).toHaveLength(2);
    expect(await job()).toEqual([]);
  });

  it('without the variable the file is not used', async () => {
    await writeFile(file, line(ago(8.5)));
    vi.stubEnv(VARIABLE, '');
    expect(await readPlannedSwitches(NOW)).toEqual([]);
    expect(await job()).toEqual(['reinicio-total']);
  });

  it('a file that is missing or cannot be read is ignored', async () => {
    expect(await job()).toEqual(['reinicio-total']);
    await mkdir(file);
    expect(await readPlannedSwitches(NOW)).toEqual([]);
    expect(await job()).toEqual(['reinicio-total']);
  });

  it.each([
    ['old', line(ago(24 * 60))],
    ['in the future', line(ago(-1))],
    ['not a time', 'yesterday\n2026-13-45T99:99:99Z\n1791383500\n2026-10-07 14:21:50\n'],
    ['empty', ''],
    ['too large', line(ago(8.5)).repeat(4000)],
  ])('a file with content that is %s is ignored', async (_case, content) => {
    await writeFile(file, content);
    expect(await readPlannedSwitches(NOW)).toEqual([]);
    expect(await job()).toEqual(['reinicio-total']);
  });
});
