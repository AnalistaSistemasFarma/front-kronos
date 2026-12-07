import 'server-only';
import type mssql from 'mssql';
import { sql } from '../mssqlPool';
import type { BlockingSnapshot, CapacityInput, DailyPoint } from './capacity';
import type { GrowthReading, TopQueryReading, VolumeReading } from './capacityProbe';

/**
 * Tables of the capacity monitor (prisma/manual/2026-12-04-system-metrics-capacity-*.sql).
 * No Prisma model. Every reader tolerates a missing table (error 208) or column (207) and
 * returns "no data", so the code can go out before the script.
 */

type Pool = mssql.ConnectionPool;

export function isMissingObjectError(error: unknown): boolean {
  const number = typeof error === 'object' && error !== null ? (error as { number?: number }).number : undefined;
  return number === 208 || number === 207;
}

const READ = `SET NOCOUNT ON; SET TRANSACTION ISOLATION LEVEL READ UNCOMMITTED; SET LOCK_TIMEOUT 3000;`;
/** Local time of Colombia (UTC-5) from a UTC column. */
const LOCAL = (col: string) => `DATEADD(hour, -5, ${col})`;
/** Monday to Friday, 08–12 and 14–18 COT (1900-01-01 was a Monday, so the modulo does not depend on DATEFIRST). */
const PEAK = (col: string) =>
  `(DATEDIFF(day, '19000101', ${LOCAL(col)}) % 7 < 5 AND DATEPART(hour, ${LOCAL(col)}) IN (8, 9, 10, 11, 14, 15, 16, 17))`;
const DAY = (col: string) => `CONVERT(CHAR(10), ${LOCAL(col)}, 23)`;

const num = (v: unknown): number | null => {
  if (v == null) return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};

async function optional<T>(fn: () => Promise<T>, fallback: T): Promise<T> {
  try {
    return await fn();
  } catch (error) {
    if (isMissingObjectError(error)) return fallback;
    throw error;
  }
}

// ---------------------------------------------------------------------------
// Writes
// ---------------------------------------------------------------------------

/** One row per head blocker and per long open transaction of the minute. Nothing when all is quiet. */
export async function insertBlockingSnapshot(pool: Pool, sampledAt: Date, snap: BlockingSnapshot): Promise<number> {
  const rows = [
    ...snap.heads.slice(0, 10).map((h) => ({
      kind: 'blocker',
      sessionId: h.sessionId,
      chainDepth: h.chainDepth,
      blockedCount: h.blockedCount,
      maxWaitMs: h.maxWaitMs,
      loginName: h.loginName,
      hostName: h.hostName,
      programName: h.programName,
      command: h.command,
      status: h.status,
      waitType: h.waitType,
      openTran: h.openTransactions,
      openTranSec: h.openTxSec,
      databaseName: h.databaseName,
      sqlText: h.sqlText,
    })),
    ...snap.openTx.slice(0, 10).map((t) => ({
      kind: 'open_tx',
      sessionId: t.sessionId,
      chainDepth: 0,
      blockedCount: 0,
      maxWaitMs: 0,
      loginName: t.loginName,
      hostName: t.hostName,
      programName: t.programName,
      command: null,
      status: t.status,
      waitType: null,
      openTran: t.openTransactions,
      openTranSec: t.openSec,
      databaseName: t.databaseName,
      sqlText: t.lastStatement,
    })),
  ];
  if (!rows.length) return 0;
  const req = pool.request().input('sampled_at', sql.DateTime2(0), sampledAt);
  const values: string[] = [];
  rows.forEach((r, i) => {
    req
      .input(`k${i}`, sql.VarChar(10), r.kind)
      .input(`s${i}`, sql.Int, r.sessionId)
      .input(`d${i}`, sql.Int, r.chainDepth)
      .input(`b${i}`, sql.Int, r.blockedCount)
      .input(`w${i}`, sql.Int, Math.min(r.maxWaitMs, 2_000_000_000))
      .input(`l${i}`, sql.NVarChar(128), r.loginName?.slice(0, 128) ?? null)
      .input(`h${i}`, sql.NVarChar(128), r.hostName?.slice(0, 128) ?? null)
      .input(`p${i}`, sql.NVarChar(128), r.programName?.slice(0, 128) ?? null)
      .input(`c${i}`, sql.NVarChar(32), r.command?.slice(0, 32) ?? null)
      .input(`st${i}`, sql.NVarChar(30), r.status?.slice(0, 30) ?? null)
      .input(`wt${i}`, sql.NVarChar(60), r.waitType?.slice(0, 60) ?? null)
      .input(`o${i}`, sql.Int, r.openTran)
      .input(`os${i}`, sql.Int, r.openTranSec)
      .input(`db${i}`, sql.NVarChar(128), r.databaseName?.slice(0, 128) ?? null)
      .input(`t${i}`, sql.NVarChar(400), r.sqlText?.slice(0, 400) ?? null);
    values.push(`(@sampled_at, @k${i}, @s${i}, @d${i}, @b${i}, @w${i}, @l${i}, @h${i}, @p${i}, @c${i}, @st${i}, @wt${i}, @o${i}, @os${i}, @db${i}, @t${i})`);
  });
  await req.query(`
    INSERT INTO dbo.system_metric_db_blocker (
      sampled_at, kind, session_id, chain_depth, blocked_count, max_wait_ms, login_name, host_name,
      program_name, command, status, wait_type, open_tran, open_tran_s, database_name, sql_text
    ) VALUES ${values.join(',\n')}`);
  return rows.length;
}

export async function insertVolumes(pool: Pool, sampledAt: Date, volumes: VolumeReading[]): Promise<void> {
  if (!volumes.length) return;
  const req = pool.request().input('sampled_at', sql.DateTime2(0), sampledAt);
  const values = volumes.slice(0, 20).map((v, i) => {
    req.input(`m${i}`, sql.NVarChar(64), v.mountPoint).input(`t${i}`, sql.BigInt, v.totalMb).input(`f${i}`, sql.BigInt, v.freeMb);
    return `(@sampled_at, @m${i}, @t${i}, @f${i})`;
  });
  await req.query(`INSERT INTO dbo.system_metric_db_volume (sampled_at, mount_point, total_mb, free_mb) VALUES ${values.join(',')}`);
}

export async function insertTopQueries(pool: Pool, sampledAt: Date, rows: TopQueryReading[]): Promise<void> {
  if (!rows.length) return;
  const req = pool.request().input('sampled_at', sql.DateTime2(0), sampledAt);
  const values = rows.slice(0, 10).map((q, i) => {
    req
      .input(`r${i}`, sql.TinyInt, i + 1)
      .input(`h${i}`, sql.VarChar(18), q.queryHash.slice(0, 18))
      .input(`s${i}`, sql.NVarChar(400), q.statement.slice(0, 400))
      .input(`e${i}`, sql.BigInt, Math.round(q.executions))
      .input(`t${i}`, sql.BigInt, Math.round(q.totalLogicalReads))
      .input(`a${i}`, sql.Float, q.avgLogicalReads)
      .input(`c${i}`, sql.BigInt, Math.round(q.totalCpuMs));
    return `(@sampled_at, @r${i}, @h${i}, @s${i}, @e${i}, @t${i}, @a${i}, @c${i})`;
  });
  await req.query(`
    INSERT INTO dbo.system_metric_db_query (
      sampled_at, rank_no, query_hash, statement, executions, total_logical_reads, avg_logical_reads, total_cpu_ms
    ) VALUES ${values.join(',')}`);
}

/** Replaces the monthly counts it receives (one row per month and metric). */
export async function upsertGrowth(pool: Pool, computedAt: Date, rows: GrowthReading[]): Promise<void> {
  for (const g of rows) {
    await pool
      .request()
      .input('month', sql.Date, new Date(`${g.month}-01T00:00:00Z`))
      .input('metric', sql.VarChar(20), g.metric)
      .input('value', sql.BigInt, g.value)
      .input('at', sql.DateTime2(0), computedAt).query(`
        UPDATE dbo.system_metric_growth_month SET value = @value, computed_at = @at
        WHERE month_start = @month AND metric = @metric;
        IF @@ROWCOUNT = 0
          INSERT INTO dbo.system_metric_growth_month (month_start, metric, value, computed_at) VALUES (@month, @metric, @value, @at);`);
  }
}

/** Last time each periodic capacity reading ran (survives restarts; null = never or no table). */
export async function readCapacityLastRuns(pool: Pool): Promise<{ volumesAt: number | null; queriesAt: number | null; growthAt: number | null }> {
  const r = await pool.request().query(`${READ}
    SELECT
      (SELECT MAX(sampled_at) FROM dbo.system_metric_db_volume) AS volumes_at,
      (SELECT MAX(sampled_at) FROM dbo.system_metric_db_query) AS queries_at,
      (SELECT MAX(computed_at) FROM dbo.system_metric_growth_month) AS growth_at`);
  const row = r.recordset?.[0] ?? {};
  const t = (v: unknown) => (v == null ? null : new Date(v as string).getTime());
  return { volumesAt: t(row.volumes_at), queriesAt: t(row.queries_at), growthAt: t(row.growth_at) };
}

// ---------------------------------------------------------------------------
// Reads for the screen and the weekly report
// ---------------------------------------------------------------------------

export type CapturedBlocker = {
  sampledAt: string;
  kind: 'blocker' | 'open_tx';
  sessionId: number;
  chainDepth: number;
  blockedCount: number;
  maxWaitMs: number;
  loginName: string | null;
  hostName: string | null;
  programName: string | null;
  command: string | null;
  status: string | null;
  waitType: string | null;
  openTran: number | null;
  openTranSec: number | null;
  databaseName: string | null;
  sqlText: string | null;
};

/** Latest captured head blockers and open transactions (one row per session and incident, newest first). */
export async function readRecentBlockers(pool: Pool, hours = 24, limit = 30): Promise<CapturedBlocker[] | null> {
  return optional(async () => {
    const r = await pool.request().input('hours', sql.Int, hours).input('limit', sql.Int, limit).query(`${READ}
      WITH ranked AS (
        SELECT *, ROW_NUMBER() OVER (PARTITION BY kind, session_id, LEFT(ISNULL(sql_text, N''), 120)
          ORDER BY blocked_count DESC, max_wait_ms DESC, open_tran_s DESC) AS rn,
          MAX(sampled_at) OVER (PARTITION BY kind, session_id, LEFT(ISNULL(sql_text, N''), 120)) AS last_seen
        FROM dbo.system_metric_db_blocker
        WHERE sampled_at >= DATEADD(hour, -@hours, SYSUTCDATETIME())
      )
      SELECT TOP (@limit) last_seen AS sampled_at, kind, session_id, chain_depth, blocked_count, max_wait_ms, login_name,
        host_name, program_name, command, status, wait_type, open_tran, open_tran_s, database_name, sql_text
      FROM ranked WHERE rn = 1
      ORDER BY last_seen DESC`);
    return r.recordset.map((x) => ({
      sampledAt: new Date(x.sampled_at).toISOString(),
      kind: x.kind === 'open_tx' ? 'open_tx' : 'blocker',
      sessionId: Number(x.session_id),
      chainDepth: Number(x.chain_depth) || 0,
      blockedCount: Number(x.blocked_count) || 0,
      maxWaitMs: Number(x.max_wait_ms) || 0,
      loginName: x.login_name ?? null,
      hostName: x.host_name ?? null,
      programName: x.program_name ?? null,
      command: x.command ?? null,
      status: x.status ?? null,
      waitType: x.wait_type ?? null,
      openTran: num(x.open_tran),
      openTranSec: num(x.open_tran_s),
      databaseName: x.database_name ?? null,
      sqlText: x.sql_text ?? null,
    }));
  }, null);
}

const daily = (rows: Array<Record<string, unknown>>): DailyPoint[] =>
  rows.filter((r) => r.v != null).map((r) => ({ day: String(r.day), value: Number(r.v) }));

/** Everything the capacity semaphore needs, from the monitor's own tables (never from business tables). */
export async function readCapacityInput(pool: Pool, now: Date, blockerProbeActive: boolean): Promise<CapacityInput> {
  // Blocking (1-minute capture).
  const blocking = await optional<CapacityInput['blocking']>(
    async () => {
      const r = await pool.request().query(`${READ}
        WITH m AS (
          SELECT sampled_at, SUM(blocked_count) AS b, MAX(max_wait_ms) AS w
          FROM dbo.system_metric_db_blocker
          WHERE kind = 'blocker' AND sampled_at >= DATEADD(day, -7, SYSUTCDATETIME())
          GROUP BY sampled_at
        )
        SELECT
          MAX(CASE WHEN sampled_at >= DATEADD(hour, -24, SYSUTCDATETIME()) THEN b END) AS peak,
          MAX(CASE WHEN sampled_at >= DATEADD(hour, -24, SYSUTCDATETIME()) THEN w END) AS wait_ms,
          SUM(CASE WHEN sampled_at >= DATEADD(hour, -24, SYSUTCDATETIME()) THEN 1 ELSE 0 END) AS minutes
        FROM m;
        SELECT ${DAY('sampled_at')} AS day, COUNT(DISTINCT sampled_at) AS v
        FROM dbo.system_metric_db_blocker
        WHERE kind = 'blocker' AND sampled_at >= DATEADD(day, -7, SYSUTCDATETIME())
        GROUP BY ${DAY('sampled_at')} ORDER BY day;`);
      const sets = r.recordsets as unknown as Array<Array<Record<string, unknown>>>;
      const head = sets[0]?.[0] ?? {};
      return {
        peakBlocked24h: num(head.peak) ?? 0,
        maxWaitMs24h: num(head.wait_ms) ?? 0,
        minutesWithBlocking24h: num(head.minutes) ?? 0,
        daily: daily(sets[1] ?? []),
        probeActive: blockerProbeActive,
      };
    },
    { peakBlocked24h: null, maxWaitMs24h: null, minutesWithBlocking24h: null, daily: [], probeActive: false }
  );

  // SQL CPU in peak hours (5-minute DB samples).
  const cpu = await pool.request().query(`${READ}
    SELECT AVG(CAST(sql_cpu_pct AS FLOAT)) AS v FROM dbo.system_metric_db
    WHERE sampled_at >= DATEADD(day, -7, SYSUTCDATETIME()) AND ${PEAK('sampled_at')};
    SELECT ${DAY('sampled_at')} AS day, AVG(CAST(sql_cpu_pct AS FLOAT)) AS v FROM dbo.system_metric_db
    WHERE sampled_at >= DATEADD(day, -7, SYSUTCDATETIME()) AND ${PEAK('sampled_at')}
    GROUP BY ${DAY('sampled_at')} ORDER BY day;`);
  const cpuSets = cpu.recordsets as unknown as Array<Array<Record<string, unknown>>>;

  // Page life expectancy (column added by the capacity script).
  const pageLife = await optional(
    async () => {
      const r = await pool.request().query(`${READ}
        SELECT TOP 1 page_life_expectancy_s AS v FROM dbo.system_metric_db
        WHERE page_life_expectancy_s IS NOT NULL ORDER BY sampled_at DESC;
        SELECT MIN(page_life_expectancy_s) AS v FROM dbo.system_metric_db
        WHERE sampled_at >= DATEADD(day, -7, SYSUTCDATETIME()) AND ${PEAK('sampled_at')};
        SELECT ${DAY('sampled_at')} AS day, AVG(CAST(page_life_expectancy_s AS FLOAT)) AS v FROM dbo.system_metric_db
        WHERE sampled_at >= DATEADD(day, -7, SYSUTCDATETIME()) AND page_life_expectancy_s IS NOT NULL
        GROUP BY ${DAY('sampled_at')} ORDER BY day;`);
      const sets = r.recordsets as unknown as Array<Array<Record<string, unknown>>>;
      return { latest: num(sets[0]?.[0]?.v), minPeak7d: num(sets[1]?.[0]?.v), daily: daily(sets[2] ?? []) };
    },
    { latest: null, minPeak7d: null, daily: [] as DailyPoint[] }
  );

  // Top-10 queries by logical reads: latest snapshot against the history.
  const topQueries = await optional(
    async () => {
      const r = await pool.request().query(`${READ}
        DECLARE @last DATETIME2(0) = (SELECT MAX(sampled_at) FROM dbo.system_metric_db_query);
        DECLARE @first DATETIME2(0) = (SELECT MIN(sampled_at) FROM dbo.system_metric_db_query);
        SELECT q.query_hash, q.statement, q.executions, q.total_logical_reads, q.avg_logical_reads, @last AS sampled_at,
          DATEDIFF(hour, @first, @last) AS history_h,
          CASE WHEN EXISTS (SELECT 1 FROM dbo.system_metric_db_query o
            WHERE o.query_hash = q.query_hash AND o.sampled_at < DATEADD(hour, -24, @last)) THEN 0 ELSE 1 END AS is_new,
          (SELECT TOP 1 o.avg_logical_reads FROM dbo.system_metric_db_query o
            WHERE o.query_hash = q.query_hash AND o.sampled_at BETWEEN DATEADD(hour, -192, @last) AND DATEADD(hour, -156, @last)
            ORDER BY o.sampled_at) AS week_ago_avg
        FROM dbo.system_metric_db_query q
        WHERE q.sampled_at = @last
        ORDER BY q.rank_no;`);
      const rows = r.recordset ?? [];
      const historyHours = num(rows[0]?.history_h) ?? 0;
      return {
        rows: rows.map((x) => {
          const avg = Number(x.avg_logical_reads) || 0;
          const weekAgo = num(x.week_ago_avg);
          return {
            queryHash: String(x.query_hash),
            statement: String(x.statement ?? ''),
            executions: Number(x.executions) || 0,
            avgLogicalReads: avg,
            totalLogicalReads: Number(x.total_logical_reads) || 0,
            isNew: historyHours >= 24 ? Number(x.is_new) === 1 : null,
            growthPct: weekAgo != null && weekAgo > 0 ? ((avg - weekAgo) / weekAgo) * 100 : null,
          };
        }),
        sampledAt: rows[0]?.sampled_at ? new Date(rows[0].sampled_at).toISOString() : null,
        historyDays: Math.floor(historyHours / 24),
      };
    },
    { rows: [], sampledAt: null, historyDays: 0 }
  );

  // Disk volumes of the database server.
  const volumes = await optional(
    async () => {
      const r = await pool.request().query(`${READ}
        DECLARE @last DATETIME2(0) = (SELECT MAX(sampled_at) FROM dbo.system_metric_db_volume);
        SELECT mount_point, total_mb, free_mb FROM dbo.system_metric_db_volume WHERE sampled_at = @last ORDER BY mount_point;
        SELECT mount_point, ${DAY('sampled_at')} AS day, MIN(free_mb) AS v FROM dbo.system_metric_db_volume
        WHERE sampled_at >= DATEADD(day, -14, SYSUTCDATETIME())
        GROUP BY mount_point, ${DAY('sampled_at')} ORDER BY mount_point, day;`);
      const sets = r.recordsets as unknown as Array<Array<Record<string, unknown>>>;
      return (sets[0] ?? []).map((v) => ({
        mountPoint: String(v.mount_point),
        totalMb: Number(v.total_mb) || 0,
        freeMb: Number(v.free_mb) || 0,
        daily: daily((sets[1] ?? []).filter((d) => d.mount_point === v.mount_point)),
      }));
    },
    [] as CapacityInput['volumes']
  );

  // App p95, pool queue and host resources (per-minute process samples).
  const app = await pool.request().query(`${READ}
    SELECT SUM(CAST(http_p95_ms AS FLOAT) * http_requests) / NULLIF(SUM(http_requests), 0) AS v
    FROM dbo.system_metric_sample
    WHERE sampled_at >= DATEADD(day, -7, SYSUTCDATETIME()) AND ${PEAK('sampled_at')} AND http_requests > 0;
    SELECT ${DAY('sampled_at')} AS day, SUM(CAST(http_p95_ms AS FLOAT) * http_requests) / NULLIF(SUM(http_requests), 0) AS v
    FROM dbo.system_metric_sample
    WHERE sampled_at >= DATEADD(day, -7, SYSUTCDATETIME()) AND ${PEAK('sampled_at')} AND http_requests > 0
    GROUP BY ${DAY('sampled_at')} ORDER BY day;
    SELECT sampled_at, SUM(ISNULL(pool_pending, 0)) AS pending
    FROM dbo.system_metric_sample
    WHERE sampled_at >= DATEADD(hour, -24, SYSUTCDATETIME())
    GROUP BY sampled_at HAVING SUM(ISNULL(pool_pending, 0)) > 0 ORDER BY sampled_at;
    SELECT COUNT(*) AS c FROM dbo.system_metric_sample WHERE sampled_at >= DATEADD(hour, -24, SYSUTCDATETIME());
    SELECT TOP 1 host FROM dbo.system_metric_sample ORDER BY sampled_at DESC;
    SELECT AVG(CAST(host_cpu_pct AS FLOAT)) AS cpu, AVG(CAST(host_mem_used_pct AS FLOAT)) AS mem
    FROM dbo.system_metric_sample
    WHERE sampled_at >= DATEADD(day, -7, SYSUTCDATETIME()) AND ${PEAK('sampled_at')};
    SELECT ${DAY('sampled_at')} AS day, AVG(CAST(host_cpu_pct AS FLOAT)) AS cpu, AVG(CAST(host_mem_used_pct AS FLOAT)) AS mem
    FROM dbo.system_metric_sample
    WHERE sampled_at >= DATEADD(day, -7, SYSUTCDATETIME()) AND ${PEAK('sampled_at')}
    GROUP BY ${DAY('sampled_at')} ORDER BY day;`);
  const appSets = app.recordsets as unknown as Array<Array<Record<string, unknown>>>;
  const queued = (appSets[2] ?? []).map((x) => ({ at: new Date(x.sampled_at as string).getTime(), pending: Number(x.pending) || 0 }));
  let longestRun = 0;
  let run = 0;
  let prevAt = 0;
  for (const q of queued) {
    run = prevAt && q.at - prevAt <= 60_000 ? run + 1 : 1;
    prevAt = q.at;
    longestRun = Math.max(longestRun, run);
  }
  const hasSamples = (Number(appSets[3]?.[0]?.c) || 0) > 0;

  const growth = await optional(
    async () => {
      const r = await pool.request().query(`${READ}
        SELECT CONVERT(CHAR(7), month_start, 126) AS month, metric, value FROM dbo.system_metric_growth_month
        WHERE month_start >= DATEADD(month, -6, SYSUTCDATETIME()) ORDER BY month_start;`);
      const byMetric = new Map<string, Array<{ month: string; value: number }>>();
      for (const x of r.recordset ?? []) {
        const list = byMetric.get(String(x.metric)) ?? [];
        list.push({ month: String(x.month), value: Number(x.value) || 0 });
        byMetric.set(String(x.metric), list);
      }
      return (['users', 'messages', 'requests'] as const).map((metric) => ({ metric, months: byMetric.get(metric) ?? [] }));
    },
    (['users', 'messages', 'requests'] as const).map((metric) => ({ metric, months: [] as Array<{ month: string; value: number }> }))
  );

  return {
    now,
    blocking,
    sqlCpuPeak: { avg7d: num(cpuSets[0]?.[0]?.v), daily: daily(cpuSets[1] ?? []) },
    pageLife,
    topQueries,
    volumes,
    appP95Peak: { avg7d: num(appSets[0]?.[0]?.v), daily: daily(appSets[1] ?? []) },
    poolPending: {
      minutesWithQueue24h: hasSamples ? queued.length : null,
      longestRunMin: hasSamples ? longestRun : null,
      maxPending24h: hasSamples ? queued.reduce((m, q) => Math.max(m, q.pending), 0) : null,
    },
    host: {
      name: appSets[4]?.[0]?.host ? String(appSets[4][0].host) : null,
      cpuPeak7d: num(appSets[5]?.[0]?.cpu),
      memPeak7d: num(appSets[5]?.[0]?.mem),
      cpuDaily: (appSets[6] ?? []).filter((x) => x.cpu != null).map((x) => ({ day: String(x.day), value: Number(x.cpu) })),
      memDaily: (appSets[6] ?? []).filter((x) => x.mem != null).map((x) => ({ day: String(x.day), value: Number(x.mem) })),
    },
    growth,
  };
}
