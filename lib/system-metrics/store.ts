import 'server-only';
import { sql } from '../mssqlPool';
import type { DbSample } from './dbProbe';
import type { EarlyWarning, WarningRule, WarningSeverity, WatchDbSample, WatchSample } from './earlyWarnings';
import type { RouteSummary, UserSummary } from './stats';

/**
 * Lectura/escritura de las tablas del Monitor del sistema (prisma/manual/2026-10-05-system-metrics.sql).
 * Sin modelo Prisma: si las tablas no existen, las escrituras fallan con el error 208 y el
 * colector se pausa (ver isMissingTableError) en vez de llenar el log.
 */

type Pool = Awaited<ReturnType<typeof import('../mssqlPool').getPool>>;

export function isMissingTableError(error: unknown): boolean {
  return typeof error === 'object' && error !== null && (error as { number?: number }).number === 208;
}

export type ProcessSample = {
  sampledAt: Date;
  host: string;
  instance: string;
  pid: number;
  cpuPct: number;
  rssMb: number;
  heapUsedMb: number;
  eventLoopP50Ms: number;
  eventLoopP99Ms: number;
  eventLoopMaxMs: number;
  hostCpuPct: number;
  hostMemUsedPct: number;
  hostMemTotalMb: number;
  httpRequests: number;
  httpErrors: number;
  httpP95Ms: number;
  outRequests: number;
  outErrors: number;
  outThrottled: number;
  poolSize: number | null;
  poolAvailable: number | null;
  poolBorrowed: number | null;
  poolPending: number | null;
};

export async function insertProcessSample(pool: Pool, s: ProcessSample): Promise<void> {
  await pool
    .request()
    .input('sampled_at', sql.DateTime2(0), s.sampledAt)
    .input('host', sql.NVarChar(128), s.host.slice(0, 128))
    .input('instance', sql.NVarChar(16), s.instance.slice(0, 16))
    .input('pid', sql.Int, s.pid)
    .input('cpu_pct', sql.Decimal(6, 2), s.cpuPct)
    .input('rss_mb', sql.Int, s.rssMb)
    .input('heap_used_mb', sql.Int, s.heapUsedMb)
    .input('el_p50', sql.Decimal(9, 2), s.eventLoopP50Ms)
    .input('el_p99', sql.Decimal(9, 2), s.eventLoopP99Ms)
    .input('el_max', sql.Decimal(9, 2), Math.min(s.eventLoopMaxMs, 9_999_999))
    .input('host_cpu_pct', sql.Decimal(6, 2), s.hostCpuPct)
    .input('host_mem_used_pct', sql.Decimal(5, 2), s.hostMemUsedPct)
    .input('host_mem_total_mb', sql.Int, s.hostMemTotalMb)
    .input('http_requests', sql.Int, s.httpRequests)
    .input('http_errors', sql.Int, s.httpErrors)
    .input('http_p95_ms', sql.Int, s.httpP95Ms)
    .input('out_requests', sql.Int, s.outRequests)
    .input('out_errors', sql.Int, s.outErrors)
    .input('out_throttled', sql.Int, s.outThrottled)
    .input('pool_size', sql.SmallInt, s.poolSize)
    .input('pool_available', sql.SmallInt, s.poolAvailable)
    .input('pool_borrowed', sql.SmallInt, s.poolBorrowed)
    .input('pool_pending', sql.SmallInt, s.poolPending).query(`
      INSERT INTO dbo.system_metric_sample (
        sampled_at, host, instance, pid, cpu_pct, rss_mb, heap_used_mb,
        event_loop_p50_ms, event_loop_p99_ms, event_loop_max_ms,
        host_cpu_pct, host_mem_used_pct, host_mem_total_mb,
        http_requests, http_errors, http_p95_ms,
        out_requests, out_errors, out_throttled,
        pool_size, pool_available, pool_borrowed, pool_pending
      ) VALUES (
        @sampled_at, @host, @instance, @pid, @cpu_pct, @rss_mb, @heap_used_mb,
        @el_p50, @el_p99, @el_max,
        @host_cpu_pct, @host_mem_used_pct, @host_mem_total_mb,
        @http_requests, @http_errors, @http_p95_ms,
        @out_requests, @out_errors, @out_throttled,
        @pool_size, @pool_available, @pool_borrowed, @pool_pending
      )`);
}

/** 13 parámetros por fila → 100 filas por INSERT queda lejos del límite de 2100 de SQL Server. */
const ROUTE_CHUNK = 100;

export async function insertRouteSummaries(
  pool: Pool,
  bucketAt: Date,
  host: string,
  instance: string,
  rows: RouteSummary[]
): Promise<void> {
  for (let start = 0; start < rows.length; start += ROUTE_CHUNK) {
    const chunk = rows.slice(start, start + ROUTE_CHUNK);
    const req = pool
      .request()
      .input('bucket_at', sql.DateTime2(0), bucketAt)
      .input('host', sql.NVarChar(128), host.slice(0, 128))
      .input('instance', sql.NVarChar(16), instance.slice(0, 16));
    const values: string[] = [];
    chunk.forEach((r, i) => {
      req
        .input(`d${i}`, sql.Char(3), r.direction)
        .input(`k${i}`, sql.NVarChar(300), r.key.slice(0, 300))
        .input(`m${i}`, sql.NVarChar(80), r.module.slice(0, 80))
        .input(`rq${i}`, sql.Int, r.requests)
        .input(`e${i}`, sql.Int, r.errors)
        .input(`ce${i}`, sql.Int, r.clientErrors)
        .input(`t${i}`, sql.Int, r.throttled)
        .input(`tm${i}`, sql.BigInt, r.totalMs)
        .input(`mx${i}`, sql.Int, Math.min(r.maxMs, 2_000_000_000))
        .input(`p${i}`, sql.Int, Math.min(r.p95Ms, 2_000_000_000));
      values.push(
        `(@bucket_at, @host, @instance, @d${i}, @k${i}, @m${i}, @rq${i}, @e${i}, @ce${i}, @t${i}, @tm${i}, @mx${i}, @p${i})`
      );
    });
    await req.query(`
      INSERT INTO dbo.system_metric_route (
        bucket_at, host, instance, direction, route_key, module,
        requests, errors, client_errors, throttled, total_ms, max_ms, p95_ms
      ) VALUES ${values.join(',\n')}`);
  }
}

/** 11 parámetros por fila → 100 filas por INSERT. */
const USER_CHUNK = 100;

/** Consumo por usuario de la ventana (tabla de 2026-10-06-system-metrics-usuarios.sql). */
export async function insertUserSummaries(
  pool: Pool,
  bucketAt: Date,
  host: string,
  instance: string,
  rows: UserSummary[]
): Promise<void> {
  for (let start = 0; start < rows.length; start += USER_CHUNK) {
    const chunk = rows.slice(start, start + USER_CHUNK);
    const req = pool
      .request()
      .input('bucket_at', sql.DateTime2(0), bucketAt)
      .input('host', sql.NVarChar(128), host.slice(0, 128))
      .input('instance', sql.NVarChar(16), instance.slice(0, 16));
    const values: string[] = [];
    chunk.forEach((u, i) => {
      req
        .input(`em${i}`, sql.NVarChar(320), u.email.slice(0, 320))
        .input(`nm${i}`, sql.NVarChar(200), u.name ? u.name.slice(0, 200) : null)
        .input(`rq${i}`, sql.Int, u.requests)
        .input(`e${i}`, sql.Int, u.errors)
        .input(`tm${i}`, sql.BigInt, u.totalMs)
        .input(`mx${i}`, sql.Int, Math.min(u.maxMs, 2_000_000_000))
        .input(`p${i}`, sql.Int, Math.min(u.p95Ms, 2_000_000_000))
        .input(`md${i}`, sql.NVarChar(80), u.topModule ? u.topModule.slice(0, 80) : null);
      values.push(`(@bucket_at, @host, @instance, @em${i}, @nm${i}, @rq${i}, @e${i}, @tm${i}, @mx${i}, @p${i}, @md${i})`);
    });
    await req.query(`
      INSERT INTO dbo.system_metric_user (
        bucket_at, host, instance, user_email, user_name,
        requests, errors, total_ms, max_ms, p95_ms, top_module
      ) VALUES ${values.join(',\n')}`);
  }
}

/** 4 parámetros por fila → 200 filas por INSERT. */
const USER_MODULE_CHUNK = 200;

/**
 * Reparto real por módulo de cada persona en la ventana (tabla de
 * 2026-10-20-system-metrics-usuario-modulo.sql). Antes solo se guardaba el módulo principal y
 * todo el tiempo de la ventana se le asignaba a él ("100 % en X").
 */
export async function insertUserModuleSummaries(
  pool: Pool,
  bucketAt: Date,
  host: string,
  instance: string,
  rows: UserSummary[]
): Promise<void> {
  const flat = rows.flatMap((u) => u.modules.map((m) => ({ email: u.email, ...m })));
  for (let start = 0; start < flat.length; start += USER_MODULE_CHUNK) {
    const chunk = flat.slice(start, start + USER_MODULE_CHUNK);
    const req = pool
      .request()
      .input('bucket_at', sql.DateTime2(0), bucketAt)
      .input('host', sql.NVarChar(128), host.slice(0, 128))
      .input('instance', sql.NVarChar(16), instance.slice(0, 16));
    const values: string[] = [];
    chunk.forEach((m, i) => {
      req
        .input(`em${i}`, sql.NVarChar(320), m.email.slice(0, 320))
        .input(`md${i}`, sql.NVarChar(80), m.module.slice(0, 80))
        .input(`rq${i}`, sql.Int, m.requests)
        .input(`tm${i}`, sql.BigInt, m.totalMs);
      values.push(`(@bucket_at, @host, @instance, @em${i}, @md${i}, @rq${i}, @tm${i})`);
    });
    await req.query(`
      INSERT INTO dbo.system_metric_user_module (
        bucket_at, host, instance, user_email, module, requests, total_ms
      ) VALUES ${values.join(',\n')}`);
  }
}

/** Error 207 (invalid column): page_life_expectancy_s is not created yet (2026-12-04 capacity script). */
function isMissingColumnError(error: unknown): boolean {
  return typeof error === 'object' && error !== null && (error as { number?: number }).number === 207;
}

let dbSamplePleColumnMissing = false;

export async function insertDbSample(pool: Pool, sampledAt: Date, s: DbSample): Promise<void> {
  const withPle = !dbSamplePleColumnMissing;
  const request = pool
    .request()
    .input('sampled_at', sql.DateTime2(0), sampledAt)
    .input('has_server_state', sql.Bit, s.hasServerState)
    .input('sql_cpu_pct', sql.Decimal(6, 2), s.sqlCpuPct)
    .input('other_cpu_pct', sql.Decimal(6, 2), s.otherCpuPct)
    .input('user_connections', sql.Int, s.userConnections)
    .input('db_sessions', sql.Int, s.dbSessions)
    .input('active_requests', sql.Int, s.activeRequests)
    .input('blocked_requests', sql.Int, s.blockedRequests)
    .input('longest_wait_ms', sql.Int, s.longestWaitMs)
    .input('db_size_mb', sql.Int, s.dbSizeMb)
    .input('log_used_pct', sql.Decimal(5, 2), s.logUsedPct);
  if (withPle) request.input('ple_s', sql.Int, s.pageLifeSec == null ? null : Math.min(s.pageLifeSec, 2_000_000_000));
  try {
    await request.query(`
      INSERT INTO dbo.system_metric_db (
        sampled_at, has_server_state, sql_cpu_pct, other_cpu_pct, user_connections, db_sessions,
        active_requests, blocked_requests, longest_wait_ms, db_size_mb, log_used_pct${withPle ? ', page_life_expectancy_s' : ''}
      ) VALUES (
        @sampled_at, @has_server_state, @sql_cpu_pct, @other_cpu_pct, @user_connections, @db_sessions,
        @active_requests, @blocked_requests, @longest_wait_ms, @db_size_mb, @log_used_pct${withPle ? ', @ple_s' : ''}
      )`);
  } catch (error) {
    // Before the capacity script the column does not exist: store the sample without it.
    if (!withPle || !isMissingColumnError(error)) throw error;
    dbSamplePleColumnMissing = true;
    await insertDbSample(pool, sampledAt, s);
  }
}

/**
 * Borra datos viejos en lotes pequeños (no bloquea la tabla mucho tiempo). Tope de lotes por
 * corrida: si queda algo, lo termina la corrida del día siguiente.
 */
const ALERT_RETENTION_DAYS = 90;
const CAPACITY_RETENTION_DAYS = { blockers: 30, volumes: 90, queries: 30 } as const;

export async function deleteOldMetrics(pool: Pool, retentionDays: number): Promise<number> {
  const targets: Array<[string, string, number]> = [
    ['dbo.system_metric_sample', 'sampled_at', retentionDays],
    ['dbo.system_metric_route', 'bucket_at', retentionDays],
    ['dbo.system_metric_db', 'sampled_at', retentionDays],
    ['dbo.system_metric_user', 'bucket_at', retentionDays],
    ['dbo.system_metric_user_module', 'bucket_at', retentionDays],
    ['dbo.system_metric_alert', 'raised_at', Math.max(retentionDays, ALERT_RETENTION_DAYS)],
    // Capacity tables (2026-12-04 script): longer history for trends.
    ['dbo.system_metric_db_blocker', 'sampled_at', Math.max(retentionDays, CAPACITY_RETENTION_DAYS.blockers)],
    ['dbo.system_metric_db_volume', 'sampled_at', Math.max(retentionDays, CAPACITY_RETENTION_DAYS.volumes)],
    ['dbo.system_metric_db_query', 'sampled_at', Math.max(retentionDays, CAPACITY_RETENTION_DAYS.queries)],
  ];
  const optional = new Set([
    'dbo.system_metric_user',
    'dbo.system_metric_user_module',
    'dbo.system_metric_alert',
    'dbo.system_metric_db_blocker',
    'dbo.system_metric_db_volume',
    'dbo.system_metric_db_query',
  ]);
  let deleted = 0;
  for (const [table, column, days] of targets) {
    for (let batch = 0; batch < 40; batch += 1) {
      let n = 0;
      try {
        const r = await pool
          .request()
          .input('days', sql.Int, days)
          .query(`DELETE TOP (5000) FROM ${table} WHERE ${column} < DATEADD(day, -@days, SYSUTCDATETIME())`);
        n = r.rowsAffected?.[0] ?? 0;
      } catch (error) {
        // Usuarios y alertas van en scripts aparte: si su tabla no existe, se sigue con las demás.
        if (optional.has(table) && isMissingTableError(error)) break;
        throw error;
      }
      deleted += n;
      if (n < 5000) break;
    }
  }
  return deleted;
}

// ---------------------------------------------------------------------------
// Lecturas para la API
// ---------------------------------------------------------------------------

export const RANGES = {
  '1h': { minutes: 60, bucket: 1 },
  '6h': { minutes: 360, bucket: 5 },
  '24h': { minutes: 1440, bucket: 15 },
  '7d': { minutes: 10080, bucket: 60 },
} as const;

export type RangeKey = keyof typeof RANGES;

export function parseRange(value: string | null | undefined): RangeKey {
  return value && value in RANGES ? (value as RangeKey) : '6h';
}

/** Expresión SQL que redondea una fecha al inicio de su ventana de @bucket minutos. */
const bucketExpr = (column: string) =>
  `DATEADD(minute, (DATEDIFF(minute, '2020-01-01', ${column}) / @bucket) * @bucket, CAST('2020-01-01' AS DATETIME2(0)))`;

export type ProcessSeriesRow = {
  bucket: string;
  host: string;
  instance: string;
  cpuPct: number | null;
  rssMb: number | null;
  heapUsedMb: number | null;
  eventLoopP99Ms: number | null;
  hostCpuPct: number | null;
  hostMemUsedPct: number | null;
  /** Minutos con dato de esta instancia en la ventana (la primera y la última pueden ir incompletas). */
  minutes: number;
  httpRequests: number;
  httpErrors: number;
  httpP95Ms: number | null;
  outRequests: number;
  outErrors: number;
  outThrottled: number;
  poolBorrowed: number | null;
  poolPending: number | null;
  poolSize: number | null;
};

export async function readProcessSeries(pool: Pool, range: RangeKey): Promise<ProcessSeriesRow[]> {
  const { minutes, bucket } = RANGES[range];
  const r = await pool
    .request()
    .input('minutes', sql.Int, minutes)
    .input('bucket', sql.Int, bucket).query(`
      SELECT
        ${bucketExpr('sampled_at')} AS bucket,
        host, instance,
        AVG(cpu_pct) AS cpu_pct,
        MAX(rss_mb) AS rss_mb,
        MAX(heap_used_mb) AS heap_used_mb,
        MAX(event_loop_p99_ms) AS event_loop_p99_ms,
        AVG(host_cpu_pct) AS host_cpu_pct,
        AVG(host_mem_used_pct) AS host_mem_used_pct,
        COUNT(*) AS minutes,
        SUM(http_requests) AS http_requests,
        SUM(http_errors) AS http_errors,
        -- Mismo cálculo que el resumen (promedio de los p95 por minuto, ponderado por tráfico):
        -- antes era el MAX y la mini gráfica quedaba siempre por encima del número grande.
        SUM(CAST(http_p95_ms AS BIGINT) * http_requests) / NULLIF(SUM(CAST(http_requests AS BIGINT)), 0) AS http_p95_ms,
        SUM(out_requests) AS out_requests,
        SUM(out_errors) AS out_errors,
        SUM(out_throttled) AS out_throttled,
        MAX(pool_borrowed) AS pool_borrowed,
        MAX(pool_pending) AS pool_pending,
        MAX(pool_size) AS pool_size
      FROM dbo.system_metric_sample
      WHERE sampled_at >= DATEADD(minute, -@minutes, SYSUTCDATETIME())
      GROUP BY ${bucketExpr('sampled_at')}, host, instance
      ORDER BY bucket, host, instance`);
  return r.recordset.map((row) => ({
    bucket: new Date(row.bucket).toISOString(),
    host: row.host,
    instance: row.instance,
    cpuPct: nullableNumber(row.cpu_pct),
    rssMb: nullableNumber(row.rss_mb),
    heapUsedMb: nullableNumber(row.heap_used_mb),
    eventLoopP99Ms: nullableNumber(row.event_loop_p99_ms),
    hostCpuPct: nullableNumber(row.host_cpu_pct),
    hostMemUsedPct: nullableNumber(row.host_mem_used_pct),
    minutes: Number(row.minutes) || 0,
    httpRequests: Number(row.http_requests) || 0,
    httpErrors: Number(row.http_errors) || 0,
    httpP95Ms: nullableNumber(row.http_p95_ms),
    outRequests: Number(row.out_requests) || 0,
    outErrors: Number(row.out_errors) || 0,
    outThrottled: Number(row.out_throttled) || 0,
    poolBorrowed: nullableNumber(row.pool_borrowed),
    poolPending: nullableNumber(row.pool_pending),
    poolSize: nullableNumber(row.pool_size),
  }));
}

export type RouteRankingRow = {
  direction: 'in' | 'out';
  key: string;
  module: string;
  requests: number;
  errors: number;
  clientErrors: number;
  throttled: number;
  totalMs: number;
  maxMs: number;
  avgMs: number;
  /** Promedio ponderado de los p95 de cada ventana de 5 min (aproximado). */
  p95Ms: number;
};

export async function readRouteRanking(
  pool: Pool,
  range: RangeKey,
  direction: 'in' | 'out',
  limit = 40
): Promise<RouteRankingRow[]> {
  const { minutes } = RANGES[range];
  const r = await pool
    .request()
    .input('minutes', sql.Int, minutes)
    .input('direction', sql.Char(3), direction)
    .input('limit', sql.Int, limit).query(`
      SELECT TOP (@limit)
        route_key, module,
        SUM(CAST(requests AS BIGINT)) AS requests,
        SUM(CAST(errors AS BIGINT)) AS errors,
        SUM(CAST(client_errors AS BIGINT)) AS client_errors,
        SUM(CAST(throttled AS BIGINT)) AS throttled,
        SUM(total_ms) AS total_ms,
        MAX(max_ms) AS max_ms,
        SUM(CAST(p95_ms AS BIGINT) * requests) / NULLIF(SUM(CAST(requests AS BIGINT)), 0) AS p95_ms
      FROM dbo.system_metric_route
      WHERE bucket_at >= DATEADD(minute, -@minutes, SYSUTCDATETIME())
        AND direction = @direction
      GROUP BY route_key, module
      ORDER BY SUM(total_ms) DESC, SUM(CAST(requests AS BIGINT)) DESC`);
  return r.recordset.map((row) => {
    const requests = Number(row.requests) || 0;
    const totalMs = Number(row.total_ms) || 0;
    return {
      direction,
      key: row.route_key,
      module: row.module,
      requests,
      errors: Number(row.errors) || 0,
      clientErrors: Number(row.client_errors) || 0,
      throttled: Number(row.throttled) || 0,
      totalMs,
      maxMs: Number(row.max_ms) || 0,
      avgMs: requests ? Math.round(totalMs / requests) : 0,
      p95Ms: Number(row.p95_ms) || 0,
    };
  });
}

export type ModuleShareRow = { module: string; requests: number; totalMs: number; errors: number };

export async function readModuleShare(pool: Pool, range: RangeKey): Promise<ModuleShareRow[]> {
  const { minutes } = RANGES[range];
  const r = await pool.request().input('minutes', sql.Int, minutes).query(`
      SELECT module,
        SUM(CAST(requests AS BIGINT)) AS requests,
        SUM(total_ms) AS total_ms,
        SUM(CAST(errors AS BIGINT)) AS errors
      FROM dbo.system_metric_route
      WHERE bucket_at >= DATEADD(minute, -@minutes, SYSUTCDATETIME()) AND direction = 'in'
      GROUP BY module
      ORDER BY SUM(total_ms) DESC`);
  return r.recordset.map((row) => ({
    module: row.module,
    requests: Number(row.requests) || 0,
    totalMs: Number(row.total_ms) || 0,
    errors: Number(row.errors) || 0,
  }));
}

export type DbSeriesRow = {
  bucket: string;
  hasServerState: boolean;
  sqlCpuPct: number | null;
  otherCpuPct: number | null;
  userConnections: number | null;
  dbSessions: number | null;
  activeRequests: number | null;
  blockedRequests: number | null;
  longestWaitMs: number | null;
  dbSizeMb: number | null;
  logUsedPct: number | null;
};

export async function readDbSeries(pool: Pool, range: RangeKey): Promise<DbSeriesRow[]> {
  const { minutes, bucket } = RANGES[range];
  // La foto de SQL es cada 5 minutos: no tiene sentido agrupar en ventanas más chicas.
  const dbBucket = Math.max(bucket, 5);
  const r = await pool
    .request()
    .input('minutes', sql.Int, minutes)
    .input('bucket', sql.Int, dbBucket).query(`
      SELECT
        ${bucketExpr('sampled_at')} AS bucket,
        CAST(MAX(CAST(has_server_state AS INT)) AS BIT) AS has_server_state,
        AVG(sql_cpu_pct) AS sql_cpu_pct,
        AVG(other_cpu_pct) AS other_cpu_pct,
        MAX(user_connections) AS user_connections,
        MAX(db_sessions) AS db_sessions,
        MAX(active_requests) AS active_requests,
        MAX(blocked_requests) AS blocked_requests,
        MAX(longest_wait_ms) AS longest_wait_ms,
        MAX(db_size_mb) AS db_size_mb,
        MAX(log_used_pct) AS log_used_pct
      FROM dbo.system_metric_db
      WHERE sampled_at >= DATEADD(minute, -@minutes, SYSUTCDATETIME())
      GROUP BY ${bucketExpr('sampled_at')}
      ORDER BY bucket`);
  return r.recordset.map((row) => ({
    bucket: new Date(row.bucket).toISOString(),
    hasServerState: Boolean(row.has_server_state),
    sqlCpuPct: nullableNumber(row.sql_cpu_pct),
    otherCpuPct: nullableNumber(row.other_cpu_pct),
    userConnections: nullableNumber(row.user_connections),
    dbSessions: nullableNumber(row.db_sessions),
    activeRequests: nullableNumber(row.active_requests),
    blockedRequests: nullableNumber(row.blocked_requests),
    longestWaitMs: nullableNumber(row.longest_wait_ms),
    dbSizeMb: nullableNumber(row.db_size_mb),
    logUsedPct: nullableNumber(row.log_used_pct),
  }));
}

export type PeriodSummary = {
  /** Filas (minutos × instancias). */
  samples: number;
  /** Minutos distintos con dato: sirve para saber si dos periodos son comparables. */
  minutes: number;
  requests: number;
  errors: number;
  /** p95 promedio ponderado por peticiones (las ventanas con más tráfico pesan más). */
  p95Ms: number | null;
  hostCpuPct: number | null;
  hostMemUsedPct: number | null;
  maxRssMb: number | null;
  maxEventLoopP99Ms: number | null;
  outRequests: number;
  outErrors: number;
  outThrottled: number;
  maxPoolPending: number | null;
};

/** Resumen del rango actual y del rango inmediatamente anterior (para mostrar la variación). */
export async function readPeriodSummaries(
  pool: Pool,
  range: RangeKey
): Promise<{ current: PeriodSummary; previous: PeriodSummary }> {
  const { minutes } = RANGES[range];
  const r = await pool.request().input('minutes', sql.Int, minutes).query(`
      SELECT
        CASE WHEN sampled_at >= DATEADD(minute, -@minutes, SYSUTCDATETIME()) THEN 'current' ELSE 'previous' END AS period,
        COUNT(*) AS samples,
        COUNT(DISTINCT sampled_at) AS minutes,
        SUM(CAST(http_requests AS BIGINT)) AS requests,
        SUM(CAST(http_errors AS BIGINT)) AS errors,
        SUM(CAST(http_p95_ms AS BIGINT) * http_requests) / NULLIF(SUM(CAST(http_requests AS BIGINT)), 0) AS p95_ms,
        AVG(host_cpu_pct) AS host_cpu_pct,
        AVG(host_mem_used_pct) AS host_mem_used_pct,
        MAX(rss_mb) AS max_rss_mb,
        MAX(event_loop_p99_ms) AS max_event_loop_p99_ms,
        SUM(CAST(out_requests AS BIGINT)) AS out_requests,
        SUM(CAST(out_errors AS BIGINT)) AS out_errors,
        SUM(CAST(out_throttled AS BIGINT)) AS out_throttled,
        MAX(pool_pending) AS max_pool_pending
      FROM dbo.system_metric_sample
      WHERE sampled_at >= DATEADD(minute, -2 * @minutes, SYSUTCDATETIME())
      GROUP BY CASE WHEN sampled_at >= DATEADD(minute, -@minutes, SYSUTCDATETIME()) THEN 'current' ELSE 'previous' END`);
  const empty: PeriodSummary = {
    samples: 0,
    minutes: 0,
    requests: 0,
    errors: 0,
    p95Ms: null,
    hostCpuPct: null,
    hostMemUsedPct: null,
    maxRssMb: null,
    maxEventLoopP99Ms: null,
    outRequests: 0,
    outErrors: 0,
    outThrottled: 0,
    maxPoolPending: null,
  };
  const out = { current: { ...empty }, previous: { ...empty } };
  for (const row of r.recordset) {
    const target = row.period === 'current' ? out.current : out.previous;
    Object.assign(target, {
      samples: Number(row.samples) || 0,
      minutes: Number(row.minutes) || 0,
      requests: Number(row.requests) || 0,
      errors: Number(row.errors) || 0,
      p95Ms: nullableNumber(row.p95_ms),
      hostCpuPct: nullableNumber(row.host_cpu_pct),
      hostMemUsedPct: nullableNumber(row.host_mem_used_pct),
      maxRssMb: nullableNumber(row.max_rss_mb),
      maxEventLoopP99Ms: nullableNumber(row.max_event_loop_p99_ms),
      outRequests: Number(row.out_requests) || 0,
      outErrors: Number(row.out_errors) || 0,
      outThrottled: Number(row.out_throttled) || 0,
      maxPoolPending: nullableNumber(row.max_pool_pending),
    });
  }
  return out;
}

export type ModuleSeriesRow = { bucket: string; module: string; requests: number; totalMs: number };

/** Tiempo de servidor por módulo y por ventana (para las barras apiladas "Tiempo de servidor"). */
export async function readModuleSeries(pool: Pool, range: RangeKey): Promise<ModuleSeriesRow[]> {
  const { minutes, bucket } = RANGES[range];
  // Las rutas se guardan cada 5 minutos: ventanas más chicas quedarían con huecos.
  const routeBucket = Math.max(bucket, 5);
  const r = await pool
    .request()
    .input('minutes', sql.Int, minutes)
    .input('bucket', sql.Int, routeBucket).query(`
      SELECT ${bucketExpr('bucket_at')} AS bucket, module,
        SUM(CAST(requests AS BIGINT)) AS requests,
        SUM(total_ms) AS total_ms
      FROM dbo.system_metric_route
      WHERE bucket_at >= DATEADD(minute, -@minutes, SYSUTCDATETIME()) AND direction = 'in'
      GROUP BY ${bucketExpr('bucket_at')}, module
      ORDER BY bucket`);
  return r.recordset.map((row) => ({
    bucket: new Date(row.bucket).toISOString(),
    module: row.module,
    requests: Number(row.requests) || 0,
    totalMs: Number(row.total_ms) || 0,
  }));
}

export type RouteSeriesRow = {
  bucket: string;
  requests: number;
  errors: number;
  throttled: number;
  avgMs: number;
  p95Ms: number;
  maxMs: number;
};

/** Historia de UNA ruta o servicio externo (hoja de detalle). */
export async function readRouteSeries(
  pool: Pool,
  range: RangeKey,
  direction: 'in' | 'out',
  key: string
): Promise<RouteSeriesRow[]> {
  const { minutes, bucket } = RANGES[range];
  const r = await pool
    .request()
    .input('minutes', sql.Int, minutes)
    .input('bucket', sql.Int, Math.max(bucket, 5))
    .input('direction', sql.Char(3), direction)
    .input('key', sql.NVarChar(300), key.slice(0, 300)).query(`
      SELECT ${bucketExpr('bucket_at')} AS bucket,
        SUM(CAST(requests AS BIGINT)) AS requests,
        SUM(CAST(errors AS BIGINT)) AS errors,
        SUM(CAST(throttled AS BIGINT)) AS throttled,
        SUM(total_ms) AS total_ms,
        SUM(CAST(p95_ms AS BIGINT) * requests) / NULLIF(SUM(CAST(requests AS BIGINT)), 0) AS p95_ms,
        MAX(max_ms) AS max_ms
      FROM dbo.system_metric_route
      WHERE bucket_at >= DATEADD(minute, -@minutes, SYSUTCDATETIME())
        AND direction = @direction AND route_key = @key
      GROUP BY ${bucketExpr('bucket_at')}
      ORDER BY bucket`);
  return r.recordset.map((row) => {
    const requests = Number(row.requests) || 0;
    return {
      bucket: new Date(row.bucket).toISOString(),
      requests,
      errors: Number(row.errors) || 0,
      throttled: Number(row.throttled) || 0,
      avgMs: requests ? Math.round((Number(row.total_ms) || 0) / requests) : 0,
      p95Ms: Number(row.p95_ms) || 0,
      maxMs: Number(row.max_ms) || 0,
    };
  });
}

export type ProcessLifetimeRow = {
  host: string;
  instance: string;
  pid: number;
  firstSeen: string;
  lastSeen: string;
};

/**
 * Cada proceso (pid) visto en el rango. Si una instancia tiene varios pid, se reinició
 * (pm2 por caída, por memoria o por el cron_restart de las 00:02).
 */
export async function readProcessLifetimes(pool: Pool, range: RangeKey): Promise<ProcessLifetimeRow[]> {
  const { minutes } = RANGES[range];
  const r = await pool.request().input('minutes', sql.Int, minutes).query(`
      SELECT host, instance, pid, MIN(sampled_at) AS first_seen, MAX(sampled_at) AS last_seen
      FROM dbo.system_metric_sample
      WHERE sampled_at >= DATEADD(minute, -@minutes, SYSUTCDATETIME())
      GROUP BY host, instance, pid
      ORDER BY MIN(sampled_at)`);
  return r.recordset.map((row) => ({
    host: row.host,
    instance: row.instance,
    pid: Number(row.pid),
    firstSeen: new Date(row.first_seen).toISOString(),
    lastSeen: new Date(row.last_seen).toISOString(),
  }));
}

export type UserRankingRow = {
  email: string;
  name: string | null;
  requests: number;
  errors: number;
  totalMs: number;
  maxMs: number;
  avgMs: number;
  /** Promedio ponderado de los p95 de cada ventana de 5 min (aproximado). */
  p95Ms: number;
  /** Módulo donde más tiempo de servidor gastó en el rango. */
  topModule: string | null;
  lastSeen: string;
  /** Tiempo por módulo. Exacto desde system_metric_user_module; ver `modulesApproximate`. */
  modules: Array<{ module: string; totalMs: number }>;
  /**
   * true si parte del rango viene de datos viejos (sin la tabla por módulo), donde todo el
   * tiempo de cada ventana se le asignaba a su módulo principal: ahí el % por módulo no es real.
   */
  modulesApproximate: boolean;
};

/**
 * Consulta del ranking. Las ventanas en las que la persona solo tuvo peticiones que esperan
 * (pulso del chat: total_ms = 0) no son actividad: no cuentan en peticiones, promedio ni p95
 * (antes bajaban el promedio y el p95, que para esas ventanas valía 0).
 * Con `withModules`, el tiempo de una ventana que ya tiene su reparto por módulo no se asigna
 * al módulo principal (approx_ms solo cubre ventanas viejas).
 */
const userRankingSql = (withModules: boolean) => `
      SELECT LOWER(u.user_email) AS user_email, MAX(u.user_name) AS user_name, u.top_module,
        SUM(CAST(u.requests AS BIGINT)) AS requests,
        SUM(CAST(u.errors AS BIGINT)) AS errors,
        SUM(u.total_ms) AS total_ms,
        MAX(u.max_ms) AS max_ms,
        SUM(CAST(u.p95_ms AS BIGINT) * u.requests) AS p95_weighted,
        ${withModules ? 'SUM(CASE WHEN m.user_email IS NULL THEN u.total_ms ELSE 0 END)' : 'SUM(u.total_ms)'} AS approx_ms,
        MAX(u.bucket_at) AS last_seen
      FROM dbo.system_metric_user u
      ${
        withModules
          ? `LEFT JOIN (
          SELECT DISTINCT bucket_at, host, instance, user_email
          FROM dbo.system_metric_user_module
          WHERE bucket_at >= DATEADD(minute, -@minutes, SYSUTCDATETIME())
        ) m ON m.bucket_at = u.bucket_at AND m.host = u.host AND m.instance = u.instance AND m.user_email = u.user_email`
          : ''
      }
      WHERE u.bucket_at >= DATEADD(minute, -@minutes, SYSUTCDATETIME())
        AND u.total_ms > 0
      GROUP BY LOWER(u.user_email), u.top_module`;

/** Usuarios ordenados por tiempo de servidor consumido en el rango. */
// Tope alto a propósito: el monitor muestra a TODAS las personas con actividad en el rango.
export async function readUserRanking(pool: Pool, range: RangeKey, limit = 2000): Promise<UserRankingRow[]> {
  const { minutes } = RANGES[range];
  let withModules = true;
  let r;
  let exact: Array<{ user_email: string; module: string; total_ms: number }> = [];
  try {
    const [main, mods] = await Promise.all([
      pool.request().input('minutes', sql.Int, minutes).query(userRankingSql(true)),
      pool.request().input('minutes', sql.Int, minutes).query(`
        SELECT LOWER(user_email) AS user_email, module, SUM(total_ms) AS total_ms
        FROM dbo.system_metric_user_module
        WHERE bucket_at >= DATEADD(minute, -@minutes, SYSUTCDATETIME())
        GROUP BY LOWER(user_email), module`),
    ]);
    r = main;
    exact = mods.recordset;
  } catch (error) {
    // Sin la tabla por módulo (script 2026-10-20 sin correr): reparto aproximado de antes.
    if (!isMissingTableError(error)) throw error;
    withModules = false;
    r = await pool.request().input('minutes', sql.Int, minutes).query(userRankingSql(false));
  }

  // Llega una fila por (usuario, módulo principal de cada ventana): se junta por usuario y se
  // queda como módulo principal el que sumó más tiempo.
  type Acc = UserRankingRow & { p95Weighted: number; moduleMs: Map<string, number> };
  const byUser = new Map<string, Acc>();
  for (const row of r.recordset) {
    const email = String(row.user_email);
    const cur: Acc = byUser.get(email) ?? {
      email,
      name: null,
      requests: 0,
      errors: 0,
      totalMs: 0,
      maxMs: 0,
      avgMs: 0,
      p95Ms: 0,
      topModule: null,
      lastSeen: new Date(0).toISOString(),
      modules: [],
      modulesApproximate: false,
      p95Weighted: 0,
      moduleMs: new Map<string, number>(),
    };
    const totalMs = Number(row.total_ms) || 0;
    const approxMs = Number(row.approx_ms) || 0;
    if (row.user_name) cur.name = String(row.user_name);
    cur.requests += Number(row.requests) || 0;
    cur.errors += Number(row.errors) || 0;
    cur.totalMs += totalMs;
    cur.maxMs = Math.max(cur.maxMs, Number(row.max_ms) || 0);
    cur.p95Weighted += Number(row.p95_weighted) || 0;
    if (row.top_module && approxMs > 0) {
      const topMod = String(row.top_module);
      cur.moduleMs.set(topMod, (cur.moduleMs.get(topMod) ?? 0) + approxMs);
      cur.modulesApproximate = true;
    }
    const seen = new Date(row.last_seen).toISOString();
    if (seen > cur.lastSeen) cur.lastSeen = seen;
    byUser.set(email, cur);
  }
  if (withModules) {
    for (const row of exact) {
      const cur = byUser.get(String(row.user_email));
      if (!cur) continue;
      const mod = String(row.module);
      cur.moduleMs.set(mod, (cur.moduleMs.get(mod) ?? 0) + (Number(row.total_ms) || 0));
    }
  }

  return Array.from(byUser.values())
    .map(({ p95Weighted, moduleMs, ...u }) => {
      let topModule: string | null = null;
      let topMs = -1;
      for (const [module, ms] of moduleMs) {
        if (ms > topMs) {
          topModule = module;
          topMs = ms;
        }
      }
      return {
        ...u,
        avgMs: u.requests ? Math.round(u.totalMs / u.requests) : 0,
        p95Ms: u.requests ? Math.round(p95Weighted / u.requests) : 0,
        topModule,
        modules: Array.from(moduleMs, ([mod, totalMs]) => ({ module: mod, totalMs })).sort(
          (a, b) => b.totalMs - a.totalMs
        ),
      };
    })
    .sort((a, b) => b.totalMs - a.totalMs || b.requests - a.requests)
    .slice(0, limit);
}

export type ActiveUsersSummary = {
  /** Usuarios distintos con actividad en los últimos 15 minutos. */
  activeNow: number;
  /** Usuarios distintos en todo el rango. */
  inRange: number;
  /** Usuarios distintos en el rango anterior (para la variación). */
  previousRange: number;
  /** Usuarios distintos por ventana del rango (gráfica). */
  series: Array<{ bucket: string; users: number }>;
};

export async function readActiveUsers(pool: Pool, range: RangeKey): Promise<ActiveUsersSummary> {
  const { minutes, bucket } = RANGES[range];
  const r = await pool
    .request()
    .input('minutes', sql.Int, minutes)
    .input('bucket', sql.Int, Math.max(bucket, 5)).query(`
      -- Activo = tuvo al menos una petición con duración (total_ms > 0): tener la pestaña
      -- abierta con el pulso del chat no cuenta. "Ahora" son las 3 últimas ventanas guardadas
      -- (≈ 15 min de actividad: la ventana en curso aún no se guarda, por eso 20 y no 15).
      SELECT
        (SELECT COUNT(DISTINCT user_email) FROM dbo.system_metric_user
          WHERE bucket_at >= DATEADD(minute, -20, SYSUTCDATETIME()) AND total_ms > 0) AS active_now,
        (SELECT COUNT(DISTINCT user_email) FROM dbo.system_metric_user
          WHERE bucket_at >= DATEADD(minute, -@minutes, SYSUTCDATETIME()) AND total_ms > 0) AS in_range,
        (SELECT COUNT(DISTINCT user_email) FROM dbo.system_metric_user
          WHERE bucket_at >= DATEADD(minute, -2 * @minutes, SYSUTCDATETIME())
            AND bucket_at < DATEADD(minute, -@minutes, SYSUTCDATETIME()) AND total_ms > 0) AS previous_range;

      SELECT ${bucketExpr('bucket_at')} AS bucket, COUNT(DISTINCT user_email) AS users
      FROM dbo.system_metric_user
      WHERE bucket_at >= DATEADD(minute, -@minutes, SYSUTCDATETIME()) AND total_ms > 0
      GROUP BY ${bucketExpr('bucket_at')}
      ORDER BY bucket`);
  const recordsets = r.recordsets as unknown as Array<Array<Record<string, unknown>>>;
  const counts = recordsets[0]?.[0] ?? {};
  return {
    activeNow: Number(counts.active_now) || 0,
    inRange: Number(counts.in_range) || 0,
    previousRange: Number(counts.previous_range) || 0,
    series: (recordsets[1] ?? []).map((row) => ({
      bucket: new Date(row.bucket as string).toISOString(),
      users: Number(row.users) || 0,
    })),
  };
}

// ---------------------------------------------------------------------------
// Alertas tempranas (tabla de 2026-10-07-system-metrics-alertas.sql)
// ---------------------------------------------------------------------------

/** Muestras crudas (minuto a minuto, por proceso) y fotos de SQL recientes para evaluar alertas. */
export async function readWatchWindow(
  pool: Pool,
  minutes: number
): Promise<{ samples: WatchSample[]; db: WatchDbSample[] }> {
  const r = await pool.request().input('minutes', sql.Int, minutes).query(`
      SELECT sampled_at, host, instance, pid, host_cpu_pct, host_mem_used_pct, host_mem_total_mb, rss_mb,
        event_loop_p99_ms, event_loop_max_ms, http_requests, http_errors, pool_pending
      FROM dbo.system_metric_sample
      WHERE sampled_at >= DATEADD(minute, -@minutes, SYSUTCDATETIME())
      ORDER BY sampled_at;

      SELECT TOP 3 sampled_at, blocked_requests, longest_wait_ms, log_used_pct
      FROM dbo.system_metric_db
      WHERE sampled_at >= DATEADD(minute, -30, SYSUTCDATETIME())
      ORDER BY sampled_at DESC`);
  const recordsets = r.recordsets as unknown as Array<Array<Record<string, unknown>>>;
  return {
    samples: (recordsets[0] ?? []).map((row) => ({
      sampledAt: new Date(row.sampled_at as string).toISOString(),
      host: String(row.host),
      instance: String(row.instance),
      pid: Number(row.pid),
      hostCpuPct: nullableNumber(row.host_cpu_pct),
      hostMemUsedPct: nullableNumber(row.host_mem_used_pct),
      hostMemTotalMb: nullableNumber(row.host_mem_total_mb),
      rssMb: nullableNumber(row.rss_mb),
      eventLoopP99Ms: nullableNumber(row.event_loop_p99_ms),
      eventLoopMaxMs: nullableNumber(row.event_loop_max_ms),
      httpRequests: Number(row.http_requests) || 0,
      httpErrors: Number(row.http_errors) || 0,
      poolPending: nullableNumber(row.pool_pending),
    })),
    db: (recordsets[1] ?? []).map((row) => ({
      sampledAt: new Date(row.sampled_at as string).toISOString(),
      blockedRequests: nullableNumber(row.blocked_requests),
      longestWaitMs: nullableNumber(row.longest_wait_ms),
      logUsedPct: nullableNumber(row.log_used_pct),
    })),
  };
}

export type AlertRow = EarlyWarning & { id: number; raisedAt: string; host: string; notified: number };

/** Alertas disparadas en las últimas `hours` horas, la más reciente primero. */
export async function readRecentAlerts(pool: Pool, hours: number, limit = 200): Promise<AlertRow[]> {
  const r = await pool
    .request()
    .input('hours', sql.Int, hours)
    .input('limit', sql.Int, limit).query(`
      SELECT TOP (@limit) id, raised_at, host, alert_key, [rule], severity, title, happening, why, risk, action, notified
      FROM dbo.system_metric_alert
      WHERE raised_at >= DATEADD(hour, -@hours, SYSUTCDATETIME())
      ORDER BY raised_at DESC, id DESC`);
  return r.recordset.map((row) => ({
    id: Number(row.id),
    raisedAt: new Date(row.raised_at).toISOString(),
    host: row.host,
    key: row.alert_key,
    rule: row.rule as WarningRule,
    severity: row.severity as WarningSeverity,
    title: row.title,
    happening: row.happening,
    why: row.why,
    risk: row.risk,
    action: row.action,
    notified: Number(row.notified) || 0,
  }));
}

export async function insertAlert(pool: Pool, raisedAt: Date, host: string, w: EarlyWarning, notified: number): Promise<void> {
  await pool
    .request()
    .input('raised_at', sql.DateTime2(0), raisedAt)
    .input('host', sql.NVarChar(128), host.slice(0, 128))
    .input('alert_key', sql.NVarChar(120), w.key.slice(0, 120))
    .input('rule', sql.NVarChar(40), w.rule)
    .input('severity', sql.VarChar(10), w.severity)
    .input('title', sql.NVarChar(300), w.title.slice(0, 300))
    .input('happening', sql.NVarChar(1000), w.happening.slice(0, 1000))
    .input('why', sql.NVarChar(1000), w.why.slice(0, 1000))
    .input('risk', sql.NVarChar(1000), w.risk.slice(0, 1000))
    .input('action', sql.NVarChar(1000), w.action.slice(0, 1000))
    .input('notified', sql.Int, notified).query(`
      INSERT INTO dbo.system_metric_alert (
        raised_at, host, alert_key, [rule], severity, title, happening, why, risk, action, notified
      ) VALUES (
        @raised_at, @host, @alert_key, @rule, @severity, @title, @happening, @why, @risk, @action, @notified
      )`);
}

// ---------------------------------------------------------------------------
// Quién recibe las alertas (tabla de 2026-10-09-system-metrics-alertas-suscriptores.sql)
// Nadie las recibe hasta activar «Recibir alertas» en el monitor.
// ---------------------------------------------------------------------------

/** Correos (en minúsculas) que activaron «Recibir alertas». */
export async function readAlertSubscribers(pool: Pool): Promise<Set<string>> {
  const r = await pool.request().query(`SELECT email FROM dbo.system_metric_alert_subscriber`);
  return new Set(r.recordset.map((row) => String(row.email).trim().toLowerCase()).filter(Boolean));
}

export async function isAlertSubscriber(pool: Pool, email: string): Promise<boolean> {
  const r = await pool
    .request()
    .input('email', sql.NVarChar(320), email.trim().toLowerCase().slice(0, 320))
    .query(`SELECT 1 AS yes FROM dbo.system_metric_alert_subscriber WHERE email = @email`);
  return r.recordset.length > 0;
}

export async function setAlertSubscription(pool: Pool, email: string, enabled: boolean): Promise<void> {
  const request = pool.request().input('email', sql.NVarChar(320), email.trim().toLowerCase().slice(0, 320));
  if (enabled) {
    await request.query(`
      IF NOT EXISTS (SELECT 1 FROM dbo.system_metric_alert_subscriber WHERE email = @email)
        INSERT INTO dbo.system_metric_alert_subscriber (email) VALUES (@email)`);
  } else {
    await request.query(`DELETE FROM dbo.system_metric_alert_subscriber WHERE email = @email`);
  }
}

function nullableNumber(value: unknown): number | null {
  if (value == null) return null;
  const n = Number(value);
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : null;
}
