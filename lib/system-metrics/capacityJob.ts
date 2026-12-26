import 'server-only';
import { buildCapacityReport, cotParts, evaluateBlockerAlerts, isWeeklyReportDue, weeklyReportKey, weeklyReportWarning } from './capacity';
import { brandName } from '../brand/config';

/**
 * Capacity cycle of the Monitor del sistema. The collector calls it every minute, only in the
 * primary process and after it stored its own sample:
 *   - every minute: head-blocker probe (1 cheap DMV round trip) + its alerts;
 *   - every hour: free disk of the database server and the top-10 queries by logical reads;
 *   - every night (02:00 COT), or once when nothing was computed yet outside office hours:
 *     monthly growth of users, chat messages and requests;
 *   - Monday 07:00 COT: weekly capacity report to the alert subscribers.
 * One cycle at a time. A missing table pauses the cycle 10 minutes (script not run yet).
 *
 * Switch: SYSTEM_CAPACITY_ENABLED=false turns it off (default: on when the collector is on).
 */

type Pool = Awaited<ReturnType<typeof import('../mssqlPool').getPool>>;

const HOURLY_MS = 60 * 60_000;
const PAUSE_MISSING_MS = 10 * 60_000;
const GROWTH_HOUR_COT = 2;
const BLOCKER_PROBE_FRESH_MS = 3 * 60_000;

export type CapacityJobStatus = {
  enabled: boolean;
  lastBlockerProbeAt: string | null;
  lastError: string | null;
  pausedReason: string | null;
};

type JobState = {
  status: CapacityJobStatus;
  running: boolean;
  pausedUntil: number;
  previousBlocked: boolean;
  lastBlockerOkAt: number;
  lastVolumesAt: number | null;
  lastQueriesAt: number | null;
  lastGrowthAt: number | null;
  lastRunsLoaded: boolean;
  weeklyDoneKey: string | null;
};

declare global {
  var __kronosCapacityJob: JobState | undefined;
}

export function isCapacityEnabled(): boolean {
  return process.env.SYSTEM_CAPACITY_ENABLED !== 'false';
}

function state(): JobState {
  globalThis.__kronosCapacityJob ??= {
    status: { enabled: isCapacityEnabled(), lastBlockerProbeAt: null, lastError: null, pausedReason: null },
    running: false,
    pausedUntil: 0,
    previousBlocked: false,
    lastBlockerOkAt: 0,
    lastVolumesAt: null,
    lastQueriesAt: null,
    lastGrowthAt: null,
    lastRunsLoaded: false,
    weeklyDoneKey: null,
  };
  return globalThis.__kronosCapacityJob;
}

export function getCapacityJobStatus(): CapacityJobStatus {
  return state().status;
}

/** True while the 1-minute blocker capture is working (the 5-minute blocking rule then stays quiet). */
export function isBlockerCaptureActive(now = Date.now()): boolean {
  return now - state().lastBlockerOkAt <= BLOCKER_PROBE_FRESH_MS;
}

const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e)).slice(0, 300);
const isMissing = (e: unknown) => {
  const n = typeof e === 'object' && e !== null ? (e as { number?: number }).number : undefined;
  return n === 208 || n === 207;
};

function firstMonthOfWindow(now: Date): string {
  const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 4, 1));
  return d.toISOString().slice(0, 10);
}

export async function runCapacityCycle(pool: Pool, host: string, sampledAt: Date, now = new Date()): Promise<void> {
  const st = state();
  if (!st.status.enabled || st.running || Date.now() < st.pausedUntil) return;
  st.running = true;
  const [probe, store, alertJob] = await Promise.all([import('./capacityProbe'), import('./capacityStore'), import('./alertJob')]);
  try {
    if (!st.lastRunsLoaded) {
      const last = await store.readCapacityLastRuns(pool);
      st.lastVolumesAt = last.volumesAt;
      st.lastQueriesAt = last.queriesAt;
      st.lastGrowthAt = last.growthAt;
      st.lastRunsLoaded = true;
    }

    // 1. Head blockers (every minute).
    const snap = await probe.probeBlocking(pool);
    await store.insertBlockingSnapshot(pool, sampledAt, snap);
    st.lastBlockerOkAt = Date.now();
    st.status.lastBlockerProbeAt = new Date().toISOString();
    const warnings = evaluateBlockerAlerts(snap, st.previousBlocked);
    st.previousBlocked = snap.heads.length > 0;
    if (warnings.length && alertJob.isEarlyWarningEnabled()) {
      const sent = await alertJob.raiseWarnings(pool, host, warnings, await alertJob.defaultAlertDeps(), now, {
        url: alertJob.CAPACITY_URL,
      });
      if (sent.length) console.warn(`[system-metrics] Alertas de bloqueo enviadas: ${sent.map((w) => w.key).join(', ')}`);
    }

    // 2. Disk and top queries (hourly).
    if (st.lastVolumesAt == null || now.getTime() - st.lastVolumesAt >= HOURLY_MS) {
      st.lastVolumesAt = now.getTime();
      const volumes = await probe.probeVolumes(pool).catch((e) => {
        console.warn('[system-metrics] Discos:', errorText(e));
        return [];
      });
      await store.insertVolumes(pool, sampledAt, volumes);
    }
    if (st.lastQueriesAt == null || now.getTime() - st.lastQueriesAt >= HOURLY_MS) {
      st.lastQueriesAt = now.getTime();
      const top = await probe.probeTopQueries(pool).catch((e) => {
        console.warn('[system-metrics] Consultas más pesadas:', errorText(e));
        return [];
      });
      await store.insertTopQueries(pool, sampledAt, top);
    }

    // 3. Monthly growth (nightly; the first time also outside office hours).
    const cot = cotParts(now);
    const growthToday = st.lastGrowthAt != null && cotParts(new Date(st.lastGrowthAt)).date === cot.date;
    const offHours = cot.hour < 7 || cot.hour >= 19 || cot.weekday === 0 || cot.weekday === 6;
    if (!growthToday && (cot.hour === GROWTH_HOUR_COT || (st.lastGrowthAt == null && offHours))) {
      st.lastGrowthAt = now.getTime();
      const rows = await probe.probeGrowth(pool, firstMonthOfWindow(now));
      await store.upsertGrowth(pool, now, rows);
    }

    // 4. Weekly report (Monday 07:00 COT), once per date.
    const weeklyKey = weeklyReportKey(now);
    if (isWeeklyReportDue(now) && st.weeklyDoneKey !== weeklyKey && alertJob.isEarlyWarningEnabled()) {
      const { readRecentAlerts } = await import('./store');
      const already = (await readRecentAlerts(pool, 24, 500)).some((a) => a.key === weeklyKey);
      if (!already) {
        const report = buildCapacityReport(await store.readCapacityInput(pool, now, isBlockerCaptureActive()));
        const warning = weeklyReportWarning(report, now);
        await alertJob.raiseWarnings(pool, host, [warning], await alertJob.defaultAlertDeps(), now, {
          url: alertJob.CAPACITY_URL,
          payloadFor: (w) => ({ title: `${w.title} · ${brandName()}`.slice(0, 255), body: `${w.happening}\n${w.risk}` }),
        });
        console.log(`[system-metrics] Informe semanal de capacidad enviado (${weeklyKey})`);
      }
      st.weeklyDoneKey = weeklyKey;
    }

    st.status.lastError = null;
    st.status.pausedReason = null;
  } catch (error) {
    if (isMissing(error)) {
      st.pausedUntil = Date.now() + PAUSE_MISSING_MS;
      if (!st.status.pausedReason) {
        console.warn('[system-metrics] Faltan las tablas de capacidad (prisma/manual/2026-12-04-system-metrics-capacity-*.sql); pausa de 10 min');
      }
      st.status.pausedReason = 'Faltan las tablas de capacidad en la base de datos';
    } else {
      st.status.lastError = errorText(error);
      console.warn('[system-metrics] Capacidad:', st.status.lastError);
    }
  } finally {
    st.running = false;
  }
}
