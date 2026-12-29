import { describe, expect, it } from 'vitest';
import { evaluateEarlyWarnings, type EarlyWarning, type WatchSample } from '../earlyWarnings';

const NOW = new Date('2026-10-07T14:30:20Z');
const HOST = 'TESTING';
const OTHER_SYSTEM = /pm2|windows|visor de eventos|administrador de tareas|escritorio remoto|acronis|terminalservices/i;

type Proc = { pid: number; from: number; to: number; instance?: string };

function series(procs: Proc[], over: Partial<WatchSample> = {}, host = HOST): WatchSample[] {
  const newest = Math.floor(NOW.getTime() / 60_000) * 60_000;
  return procs.flatMap(({ pid, from, to, instance = '0' }) =>
    Array.from({ length: from - to + 1 }, (_, i) => ({
      sampledAt: new Date(newest - (from - i) * 60_000).toISOString(),
      host,
      instance,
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
      ...over,
    }))
  );
}

const evaluate = (samples: WatchSample[], macHost?: string) =>
  evaluateEarlyWarnings({ now: NOW, samples, db: [], expectedProcesses: 1, macHost });

const steady: Proc[] = [{ pid: 100, from: 60, to: 0 }];
const overlap: Proc[] = [...steady, { pid: 200, from: 60, to: 0 }];

/** One situation for each rule of the server whose general text names pm2 or Windows. */
const cases: Array<[EarlyWarning['rule'], WatchSample[]]> = [
  ['duplicados', series(overlap)],
  ['congelamiento', series(overlap, { eventLoopMaxMs: 5000 })],
  ['memoria', series(steady, { hostMemUsedPct: 93 })],
  ['cpu', series(steady, { hostCpuPct: 99 })],
  ['reinicios', series([{ pid: 100, from: 60, to: 41 }, { pid: 200, from: 40, to: 21 }, { pid: 300, from: 20, to: 0 }])],
  ['reinicio-total', series([{ pid: 100, from: 60, to: 8 }, { pid: 200, from: 7, to: 0 }])],
  ['sin-datos', series([{ pid: 100, from: 60, to: 30 }, { pid: 100, from: 20, to: 0 }])],
  ['proceso-bloqueado', series(steady, { eventLoopP99Ms: 1500 })],
  ['memoria-kronos', series(steady, { rssMb: 6000 })],
];

const figures = (list: EarlyWarning[]) =>
  list.map(({ key, rule, severity, title, happening }) => ({ key, rule, severity, title, happening }));

describe('texts of the early warnings on a Mac', () => {
  it.each(cases)('%s: no text of another system, same rule and figures', (rule, samples) => {
    const general = evaluate(samples);
    const mac = evaluate(samples, HOST);

    expect(general.map((w) => w.rule)).toContain(rule);
    expect(OTHER_SYSTEM.test(JSON.stringify(general.find((w) => w.rule === rule)))).toBe(true);
    expect(JSON.stringify(mac)).not.toMatch(OTHER_SYSTEM);
    expect(figures(mac)).toEqual(figures(general));
  });

  it('the warnings of another server keep the general text', () => {
    const samples = [...series(steady, { hostMemUsedPct: 93 }), ...series(steady, { hostMemUsedPct: 93 }, 'OTHER')];
    const general = evaluate(samples);
    const mixed = evaluate(samples, HOST);
    expect(mixed.find((w) => w.key === 'memoria-OTHER')).toEqual(general.find((w) => w.key === 'memoria-OTHER'));
    expect(mixed.find((w) => w.key === `memoria-${HOST}`)?.why).not.toMatch(OTHER_SYSTEM);
  });
});
