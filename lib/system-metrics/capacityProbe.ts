import 'server-only';
import type mssql from 'mssql';
import { sql } from '../mssqlPool';
import {
  BLOCKER_THRESHOLDS,
  buildHeadBlockers,
  type BlockingRequestRow,
  type BlockingSnapshot,
  type IdleBlockerRow,
  type OpenTxRow,
} from './capacity';

/**
 * READ-ONLY DMV probes of the capacity monitor (KRONOSDB). Low impact first:
 *  - READ UNCOMMITTED, LOCK_TIMEOUT 1000, DEADLOCK_PRIORITY LOW in every batch;
 *  - a client-side timeout cancels the request (5 s for the 1-minute probe);
 *  - only DMVs, except the nightly growth count (NOLOCK, MAXDOP 1, one scan per table).
 * Without VIEW SERVER STATE the DMVs only show the own session: the probes then return empty.
 */

const PREAMBLE = `SET NOCOUNT ON; SET LOCK_TIMEOUT 1000; SET DEADLOCK_PRIORITY LOW; SET TRANSACTION ISOLATION LEVEL READ UNCOMMITTED;`;

type Pool = mssql.ConnectionPool;

const n = (v: unknown) => (v == null ? 0 : Number(v) || 0);
const s = (v: unknown) => (v == null ? null : String(v));
const clean = (v: unknown, max = 400) => (v == null ? null : String(v).replace(/\s+/g, ' ').trim().slice(0, max));

/** Runs a query and cancels it when it takes longer than `ms`. */
async function queryWithTimeout<T = Record<string, unknown>>(
  request: mssql.Request,
  text: string,
  ms: number
): Promise<mssql.IResult<T>> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      request.cancel();
      reject(new Error(`Capacity probe timeout (${ms} ms)`));
    }, ms);
  });
  try {
    return await Promise.race([request.query<T>(text), timeout]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * The 1-minute blocking probe. One round trip:
 *  1. requests of this database that are blocked, plus the requests that block them;
 *  2. head blockers without a running request (sleeping with an open transaction);
 *  3. user transactions on this database open more than BLOCKER_THRESHOLDS.openTxSec.
 */
export async function probeBlocking(pool: Pool, timeoutMs = 5000): Promise<BlockingSnapshot> {
  const request = pool.request().input('txSec', sql.Int, BLOCKER_THRESHOLDS.openTxSec);
  const r = await queryWithTimeout(
    request,
    `${PREAMBLE}
SELECT TOP (100)
  r.session_id, r.blocking_session_id, r.status, r.command, r.wait_type, r.wait_time,
  r.open_transaction_count, s.login_name, s.host_name, s.program_name, DB_NAME(r.database_id) AS database_name,
  DATEDIFF(second, '2020-01-01', s.login_time) AS session_start,
  LEFT(SUBSTRING(t.text, (r.statement_start_offset / 2) + 1,
    ((CASE r.statement_end_offset WHEN -1 THEN DATALENGTH(t.text) ELSE r.statement_end_offset END - r.statement_start_offset) / 2) + 1), 400) AS statement
FROM sys.dm_exec_requests r
JOIN sys.dm_exec_sessions s ON s.session_id = r.session_id
OUTER APPLY sys.dm_exec_sql_text(r.sql_handle) t
WHERE r.session_id <> @@SPID
  AND ((r.blocking_session_id > 0 AND r.database_id = DB_ID())
       OR r.session_id IN (SELECT blocking_session_id FROM sys.dm_exec_requests WHERE blocking_session_id > 0));

SELECT TOP (20)
  s.session_id, s.status, s.login_name, s.host_name, s.program_name, DB_NAME(s.database_id) AS database_name,
  s.open_transaction_count, DATEDIFF(second, '2020-01-01', s.login_time) AS session_start, LEFT(t.text, 400) AS last_statement
FROM sys.dm_exec_sessions s
LEFT JOIN sys.dm_exec_connections c ON c.session_id = s.session_id AND c.parent_connection_id IS NULL
OUTER APPLY sys.dm_exec_sql_text(c.most_recent_sql_handle) t
WHERE s.session_id IN (SELECT blocking_session_id FROM sys.dm_exec_requests WHERE blocking_session_id > 0)
  AND s.session_id NOT IN (SELECT session_id FROM sys.dm_exec_requests);

SELECT TOP (20)
  st.session_id, MAX(DATEDIFF(second, at.transaction_begin_time, GETDATE())) AS open_s,
  s.status, s.login_name, s.host_name, s.program_name, DB_NAME(s.database_id) AS database_name,
  s.open_transaction_count, DATEDIFF(second, '2020-01-01', s.login_time) AS session_start,
  LEFT(MAX(t.text), 400) AS last_statement
FROM sys.dm_tran_session_transactions st
JOIN sys.dm_tran_active_transactions at ON at.transaction_id = st.transaction_id
JOIN sys.dm_tran_database_transactions dt ON dt.transaction_id = st.transaction_id AND dt.database_id = DB_ID()
JOIN sys.dm_exec_sessions s ON s.session_id = st.session_id
LEFT JOIN sys.dm_exec_connections c ON c.session_id = s.session_id AND c.parent_connection_id IS NULL
OUTER APPLY sys.dm_exec_sql_text(c.most_recent_sql_handle) t
WHERE st.is_user_transaction = 1 AND s.is_user_process = 1 AND st.session_id <> @@SPID
  AND at.transaction_begin_time < DATEADD(second, -@txSec, GETDATE())
GROUP BY st.session_id, s.status, s.login_name, s.host_name, s.program_name, s.database_id,
  s.open_transaction_count, s.login_time
ORDER BY open_s DESC;`,
    timeoutMs
  );
  const sets = r.recordsets as unknown as Array<Array<Record<string, unknown>>>;
  const requests: BlockingRequestRow[] = (sets[0] ?? []).map((x) => ({
    sessionId: n(x.session_id),
    blockingSessionId: n(x.blocking_session_id),
    status: s(x.status),
    command: s(x.command),
    waitType: s(x.wait_type),
    waitMs: n(x.wait_time),
    openTransactions: n(x.open_transaction_count),
    loginName: s(x.login_name),
    hostName: s(x.host_name),
    programName: clean(x.program_name, 128),
    databaseName: s(x.database_name),
    statement: clean(x.statement),
    sessionStart: x.session_start == null ? null : String(x.session_start),
  }));
  const idle: IdleBlockerRow[] = (sets[1] ?? []).map((x) => ({
    sessionId: n(x.session_id),
    status: s(x.status),
    loginName: s(x.login_name),
    hostName: s(x.host_name),
    programName: clean(x.program_name, 128),
    databaseName: s(x.database_name),
    openTransactions: n(x.open_transaction_count),
    lastStatement: clean(x.last_statement),
    sessionStart: x.session_start == null ? null : String(x.session_start),
  }));
  const openTx: OpenTxRow[] = (sets[2] ?? []).map((x) => ({
    sessionId: n(x.session_id),
    openSec: n(x.open_s),
    status: s(x.status),
    loginName: s(x.login_name),
    hostName: s(x.host_name),
    programName: clean(x.program_name, 128),
    databaseName: s(x.database_name),
    openTransactions: n(x.open_transaction_count),
    lastStatement: clean(x.last_statement),
    sessionStart: x.session_start == null ? null : String(x.session_start),
  }));
  // Only chains with at least one victim in this database are kept (the first query filters them).
  return { heads: buildHeadBlockers(requests, idle, openTx), openTx };
}

export type VolumeReading = { mountPoint: string; totalMb: number; freeMb: number };

/** Free space of every volume that holds a database file of this SQL Server (C:, E:…). */
export async function probeVolumes(pool: Pool): Promise<VolumeReading[]> {
  const r = await queryWithTimeout<{ mount_point: string; total_mb: number; free_mb: number }>(
    pool.request(),
    `${PREAMBLE}
SELECT v.volume_mount_point AS mount_point,
  MAX(v.total_bytes) / 1048576 AS total_mb, MIN(v.available_bytes) / 1048576 AS free_mb
FROM sys.master_files mf
CROSS APPLY sys.dm_os_volume_stats(mf.database_id, mf.file_id) v
GROUP BY v.volume_mount_point;`,
    10_000
  );
  return (r.recordset ?? [])
    .map((x) => ({ mountPoint: String(x.mount_point ?? '').slice(0, 64), totalMb: n(x.total_mb), freeMb: n(x.free_mb) }))
    .filter((v) => v.mountPoint && v.totalMb > 0);
}

export type TopQueryReading = {
  queryHash: string;
  statement: string;
  executions: number;
  totalLogicalReads: number;
  avgLogicalReads: number;
  totalCpuMs: number;
};

/** Top 10 statements of this database by total logical reads (plan cache, grouped by query_hash). */
export async function probeTopQueries(pool: Pool): Promise<TopQueryReading[]> {
  const r = await queryWithTimeout(
    pool.request(),
    `${PREAMBLE}
WITH q AS (
  SELECT qs.query_hash, qs.execution_count, qs.total_logical_reads, qs.total_worker_time,
    qs.sql_handle, qs.statement_start_offset, qs.statement_end_offset
  FROM sys.dm_exec_query_stats qs
  CROSS APPLY (
    SELECT CONVERT(INT, value) AS dbid FROM sys.dm_exec_plan_attributes(qs.plan_handle) WHERE attribute = N'dbid'
  ) pa
  WHERE pa.dbid = DB_ID()
), agg AS (
  SELECT query_hash, SUM(execution_count) AS executions, SUM(total_logical_reads) AS total_reads,
    SUM(total_worker_time) / 1000 AS total_cpu_ms
  FROM q GROUP BY query_hash
), sample AS (
  SELECT query_hash, sql_handle, statement_start_offset, statement_end_offset,
    ROW_NUMBER() OVER (PARTITION BY query_hash ORDER BY total_logical_reads DESC) AS rn
  FROM q
)
SELECT TOP (10)
  CONVERT(VARCHAR(18), a.query_hash, 1) AS query_hash, a.executions, a.total_reads, a.total_cpu_ms,
  LEFT(SUBSTRING(t.text, (x.statement_start_offset / 2) + 1,
    ((CASE x.statement_end_offset WHEN -1 THEN DATALENGTH(t.text) ELSE x.statement_end_offset END - x.statement_start_offset) / 2) + 1), 400) AS statement
FROM agg a
JOIN sample x ON x.query_hash = a.query_hash AND x.rn = 1
OUTER APPLY sys.dm_exec_sql_text(x.sql_handle) t
ORDER BY a.total_reads DESC;`,
    15_000
  );
  return (r.recordset ?? []).map((x: Record<string, unknown>) => {
    const executions = n(x.executions);
    const totalLogicalReads = n(x.total_reads);
    return {
      queryHash: String(x.query_hash ?? ''),
      statement: clean(x.statement) ?? '',
      executions,
      totalLogicalReads,
      avgLogicalReads: executions > 0 ? totalLogicalReads / executions : 0,
      totalCpuMs: n(x.total_cpu_ms),
    };
  });
}

export type GrowthReading = { month: string; metric: 'users' | 'messages' | 'requests'; value: number };

/**
 * Rows created per month since `fromMonth` (YYYY-MM-01) in the user, chat_message and
 * requests_general tables. NOLOCK and MAXDOP 1: one scan per table, no shared locks. The job runs
 * it once per night (or once when the table is still empty).
 */
export async function probeGrowth(pool: Pool, fromMonth: string): Promise<GrowthReading[]> {
  const out: GrowthReading[] = [];
  const parts: Array<{ metric: GrowthReading['metric']; text: string }> = [
    { metric: 'users', text: `SELECT CONVERT(CHAR(7), createdAt, 126) AS m, COUNT_BIG(*) AS c FROM dbo.[user] WITH (NOLOCK) WHERE createdAt >= @from GROUP BY CONVERT(CHAR(7), createdAt, 126) OPTION (MAXDOP 1);` },
    { metric: 'messages', text: `SELECT CONVERT(CHAR(7), created_at, 126) AS m, COUNT_BIG(*) AS c FROM dbo.chat_message WITH (NOLOCK) WHERE created_at >= @from GROUP BY CONVERT(CHAR(7), created_at, 126) OPTION (MAXDOP 1);` },
    { metric: 'requests', text: `SELECT CONVERT(CHAR(7), created_at, 126) AS m, COUNT_BIG(*) AS c FROM dbo.requests_general WITH (NOLOCK) WHERE created_at >= @from GROUP BY CONVERT(CHAR(7), created_at, 126) OPTION (MAXDOP 1);` },
  ];
  for (const part of parts) {
    try {
      const r = await queryWithTimeout<{ m: string; c: number }>(
        pool.request().input('from', sql.DateTime2(0), new Date(`${fromMonth}T00:00:00Z`)),
        `SET NOCOUNT ON; SET LOCK_TIMEOUT 1000; SET DEADLOCK_PRIORITY LOW; ${part.text}`,
        60_000
      );
      for (const row of r.recordset ?? []) out.push({ month: String(row.m), metric: part.metric, value: n(row.c) });
    } catch (error) {
      console.warn(`[system-metrics] Crecimiento (${part.metric}):`, error instanceof Error ? error.message : error);
    }
  }
  return out;
}
