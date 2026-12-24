import 'server-only';
import os from 'node:os';
import type { EarlyWarning } from '../system-metrics/earlyWarnings';
import type { AgentUsagePayload } from './ingest';
import { buildReport, colombiaDay, evaluateAgentAlerts, rangeWindow, type AgentUsageReport, type RangeKey } from './report';
import * as store from './store';
import { pointsOf } from './prices';

/** Reads the report, rolls up the days and raises the alerts. The SQL lives in ./store. */

type Pool = Awaited<ReturnType<typeof import('../mssqlPool').getPool>>;

const DAY = 24 * 60 * 60_000;
const ROLLUP_EVERY_MS = 30 * 60_000;
const ALERTS_EVERY_MS = 15 * 60_000;
export const AGENTS_URL = '/process/system-metrics#agentes';

let lastRollupAt = 0;
let lastAlertsAt = 0;

export async function readReport(pool: Pool, range: RangeKey, now = new Date()): Promise<AgentUsageReport> {
  const w = rangeWindow(range, now);
  const hasPrevious = range !== '90d';
  const [tokens, machines, memory, realUse, agents, accounts, collectors] = await Promise.all([
    store.readTokens(pool, hasPrevious ? w.previousFrom : w.from, w.hourly),
    store.readCurrentMachines(pool),
    store.readMemorySeries(pool, w.from, w.hourly),
    store.readRealUse(pool, w.from),
    store.readAgents(pool),
    store.readAccounts(pool),
    store.readCollectors(pool),
  ]);
  // The comparison only makes sense when the previous period has data from its beginning.
  const complete = hasPrevious && tokens.some((t) => Date.parse(t.bucket) < w.previousFrom.getTime() + DAY);
  return buildReport({ now, buckets: w.buckets, tokens, hasPrevious: complete, machines, memory, realUse, agents, ...accounts, collectors });
}

/** Rolls up from the oldest day of the payload (backfill or offline buffer) or from yesterday. */
export async function rollupIfDue(pool: Pool, p: AgentUsagePayload, now = Date.now()): Promise<void> {
  const oldest = Math.min(now, ...p.usage.map((u) => Date.parse(u.hourAt)), ...p.samples.map((s) => Date.parse(s.sampledAt)));
  const late = oldest < now - 2 * DAY;
  if (!late && now - lastRollupAt < ROLLUP_EVERY_MS) return;
  lastRollupAt = now;
  await store.rollupDays(pool, colombiaDay(Math.min(oldest, now - DAY)));
}

/** AGENT_USAGE_ALERTS_NOTIFY=true sends bell and push to the subscribers. Otherwise the alert is only recorded. */
export const notifiesPeople = () => process.env.AGENT_USAGE_ALERTS_NOTIFY === 'true';

export async function raiseAgentAlerts(pool: Pool, now = new Date()): Promise<EarlyWarning[]> {
  if (now.getTime() - lastAlertsAt < ALERTS_EVERY_MS) return [];
  lastAlertsAt = now.getTime();
  const today = colombiaDay(now.getTime());
  const since = new Date(now.getTime() - 15 * DAY);
  const [report, tokens, memory] = await Promise.all([
    readReport(pool, '24h', now),
    store.readTokens(pool, since, false),
    store.readMemorySeries(pool, since, false),
  ]);
  const days = new Map<string, Map<string, number>>();
  for (const t of tokens) {
    if (t.bucket >= today) continue;
    const key = `${t.agent}|${t.platform}`;
    const perDay = days.get(key) ?? new Map<string, number>();
    perDay.set(t.bucket, (perDay.get(t.bucket) ?? 0) + pointsOf(t.model, t));
    days.set(key, perDay);
  }
  const history = new Map<string, { points: number[]; memBytes: number[] }>();
  const entry = (key: string) => {
    const e = history.get(key) ?? { points: [], memBytes: [] };
    history.set(key, e);
    return e;
  };
  for (const [key, perDay] of days) entry(key).points = [...perDay.values()];
  // Own memory only: a gateway that grows raises its own alert, not one per agent it serves.
  for (const m of memory) if (m.bucket < today) entry(`${m.agent}|${m.platform}`).memBytes.push(m.ownMemBytes);

  const { readRecentAlerts } = await import('../system-metrics/store');
  const recent = await readRecentAlerts(pool, 24, 500);
  // One notice per day and severity: these signals change slowly.
  const active = evaluateAgentAlerts(report, history).filter(
    (w) => !recent.some((a) => a.key === w.key && (a.severity === w.severity || a.severity === 'critical'))
  );
  if (!active.length) return [];
  const { defaultAlertDeps, raiseWarnings } = await import('../system-metrics/alertJob');
  const deps = await defaultAlertDeps();
  return raiseWarnings(pool, `${os.hostname()}/agents`, active, notifiesPeople() ? deps : { ...deps, recipients: async () => [] }, now, { url: AGENTS_URL });
}
