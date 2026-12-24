import 'server-only';
import { sql } from '../mssqlPool';
import type { AgentUsagePayload } from './ingest';
import type { AccountQuotaRow, AgentInfo, MachineRow, MemoryPoint, RealUseRow, TokenRow, CollectorRow } from './report';

/**
 * SQL of the agent consumption monitor (tables of prisma/manual/2026-12-23-agent-usage-monitor-*.sql,
 * no Prisma model). Days are Colombia days (UTC-5, no daylight saving time).
 */

type Pool = Awaited<ReturnType<typeof import('../mssqlPool').getPool>>;

export const RAW_RETENTION_DAYS = 90;
export const DAY_RETENTION_DAYS = 730;

export const isMissingTable = (e: unknown) => (e as { number?: number } | null)?.number === 208;

export async function saveUsage(pool: Pool, p: AgentUsagePayload, now: Date): Promise<void> {
  await pool
    .request()
    .input('machine', sql.VarChar(40), p.machine)
    .input('samples', sql.NVarChar(sql.MAX), JSON.stringify(p.samples))
    .input('usage', sql.NVarChar(sql.MAX), JSON.stringify(p.usage))
    .input('version', sql.VarChar(20), p.version)
    .input('now', sql.DateTime2(0), now)
    .input('cpuMs', sql.Int, p.collector.cpuMs)
    .input('wallMs', sql.Int, p.collector.wallMs)
    .input('rss', sql.BigInt, p.collector.maxRssBytes)
    .input('bytesRead', sql.BigInt, p.collector.bytesRead)
    .input('backlog', sql.BigInt, p.collector.backlogBytes)
    .input('skipped', sql.Int, p.collector.skipped).query(`
      SET XACT_ABORT ON; SET LOCK_TIMEOUT 5000;
      SELECT * INTO #sample FROM OPENJSON(@samples) WITH (
        sampledAt DATETIME2(0), agent VARCHAR(60), platform VARCHAR(12), isShared BIT, isOnline BIT, memBytes BIGINT,
        sharedMemBytes BIGINT, cpuPct DECIMAL(8,2), sharedCpuPct DECIMAL(8,2), processes INT, accountHash CHAR(12));
      SELECT * INTO #usage FROM OPENJSON(@usage) WITH (
        hourAt DATETIME2(0), agent VARCHAR(60), platform VARCHAR(12), mode VARCHAR(12), model VARCHAR(80), accountHash VARCHAR(12),
        input BIGINT, cacheRead BIGINT, cacheWrite5m BIGINT, cacheWrite1h BIGINT, [output] BIGINT, requests INT, turns INT);
      BEGIN TRAN;
      INSERT INTO dbo.agent_usage_sample (sampled_at, machine_code, agent_code, platform, is_shared, is_online, mem_bytes,
        shared_mem_bytes, cpu_pct, shared_cpu_pct, process_count, account_hash)
      SELECT s.sampledAt, @machine, s.agent, s.platform, s.isShared, s.isOnline, s.memBytes, s.sharedMemBytes, s.cpuPct,
        s.sharedCpuPct, s.processes, s.accountHash
      FROM #sample s
      WHERE NOT EXISTS (SELECT 1 FROM dbo.agent_usage_sample t WHERE t.sampled_at = s.sampledAt AND t.machine_code = @machine
        AND t.agent_code = s.agent AND t.platform = s.platform);
      -- Absolute totals. A collector that starts from zero may send a shorter first hour: it never lowers a total.
      UPDATE t SET input_tokens = u.input, cache_read_tokens = u.cacheRead, cache_write_5m_tokens = u.cacheWrite5m,
        cache_write_1h_tokens = u.cacheWrite1h, output_tokens = u.[output], request_count = u.requests, turn_count = u.turns
      FROM dbo.agent_usage_hour t
      JOIN #usage u ON t.hour_at = u.hourAt AND t.machine_code = @machine AND t.agent_code = u.agent AND t.platform = u.platform
        AND t.usage_mode = u.mode AND t.model = u.model AND t.account_hash = u.accountHash
      WHERE u.requests >= t.request_count AND u.turns >= t.turn_count;
      INSERT INTO dbo.agent_usage_hour (hour_at, machine_code, agent_code, platform, usage_mode, model, account_hash, input_tokens,
        cache_read_tokens, cache_write_5m_tokens, cache_write_1h_tokens, output_tokens, request_count, turn_count)
      SELECT u.hourAt, @machine, u.agent, u.platform, u.mode, u.model, u.accountHash, u.input, u.cacheRead, u.cacheWrite5m,
        u.cacheWrite1h, u.[output], u.requests, u.turns
      FROM #usage u
      WHERE NOT EXISTS (SELECT 1 FROM dbo.agent_usage_hour t WHERE t.hour_at = u.hourAt AND t.machine_code = @machine
        AND t.agent_code = u.agent AND t.platform = u.platform AND t.usage_mode = u.mode AND t.model = u.model
        AND t.account_hash = u.accountHash);
      UPDATE dbo.agent_usage_collector SET version = @version, last_seen_at = @now, cpu_ms = @cpuMs, wall_ms = @wallMs,
        max_rss_bytes = @rss, bytes_read = @bytesRead, backlog_bytes = @backlog, skipped_events = @skipped
      WHERE machine_code = @machine;
      IF @@ROWCOUNT = 0
        INSERT INTO dbo.agent_usage_collector (machine_code, version, last_seen_at, cpu_ms, wall_ms, max_rss_bytes, bytes_read,
          backlog_bytes, skipped_events)
        VALUES (@machine, @version, @now, @cpuMs, @wallMs, @rss, @bytesRead, @backlog, @skipped);
      COMMIT TRAN;`);
}

/** Rebuilds the daily rows from `fromDay` (yyyy-mm-dd, Colombia) and applies the retention. One process at a time. */
export async function rollupDays(pool: Pool, fromDay: string): Promise<void> {
  await pool
    .request()
    .input('fromDay', sql.Date, fromDay)
    .input('raw', sql.Int, RAW_RETENTION_DAYS)
    .input('days', sql.Int, DAY_RETENTION_DAYS).query(`
      SET XACT_ABORT ON; SET LOCK_TIMEOUT 5000;
      DECLARE @from DATETIME2(0) = DATEADD(HOUR, 5, CAST(@fromDay AS DATETIME2(0))), @lock INT;
      BEGIN TRAN;
      EXEC @lock = sp_getapplock @Resource = 'agent_usage_rollup', @LockMode = 'Exclusive', @LockTimeout = 0;
      IF @lock >= 0
      BEGIN
        DELETE FROM dbo.agent_usage_day WHERE usage_day >= @fromDay;
        INSERT INTO dbo.agent_usage_day (usage_day, machine_code, agent_code, platform, usage_mode, model, account_hash, input_tokens,
          cache_read_tokens, cache_write_5m_tokens, cache_write_1h_tokens, output_tokens, request_count, turn_count)
        SELECT CAST(DATEADD(HOUR, -5, hour_at) AS DATE), machine_code, agent_code, platform, usage_mode, model, account_hash,
          SUM(input_tokens), SUM(cache_read_tokens), SUM(cache_write_5m_tokens), SUM(cache_write_1h_tokens), SUM(output_tokens),
          SUM(request_count), SUM(turn_count)
        FROM dbo.agent_usage_hour WHERE hour_at >= @from
        GROUP BY CAST(DATEADD(HOUR, -5, hour_at) AS DATE), machine_code, agent_code, platform, usage_mode, model, account_hash;
        DELETE FROM dbo.agent_usage_sample_day WHERE usage_day >= @fromDay;
        INSERT INTO dbo.agent_usage_sample_day (usage_day, machine_code, agent_code, platform, is_shared, sample_count, online_count,
          mem_avg_bytes, mem_max_bytes, shared_mem_avg_bytes, cpu_avg_pct, process_avg)
        SELECT CAST(DATEADD(HOUR, -5, sampled_at) AS DATE), machine_code, agent_code, platform, MAX(CAST(is_shared AS INT)), COUNT(*),
          SUM(CAST(is_online AS INT)), AVG(mem_bytes), MAX(mem_bytes), AVG(shared_mem_bytes), AVG(cpu_pct + shared_cpu_pct),
          AVG(CAST(process_count AS DECIMAL(10,1)))
        FROM dbo.agent_usage_sample WHERE sampled_at >= @from
        GROUP BY CAST(DATEADD(HOUR, -5, sampled_at) AS DATE), machine_code, agent_code, platform;
        DELETE TOP (20000) FROM dbo.agent_usage_sample WHERE sampled_at < DATEADD(DAY, -@raw, SYSUTCDATETIME());
        DELETE TOP (20000) FROM dbo.agent_usage_hour WHERE hour_at < DATEADD(DAY, -@raw, SYSUTCDATETIME());
        DELETE TOP (5000) FROM dbo.agent_usage_day WHERE usage_day < DATEADD(DAY, -@days, SYSUTCDATETIME());
        DELETE TOP (5000) FROM dbo.agent_usage_sample_day WHERE usage_day < DATEADD(DAY, -@days, SYSUTCDATETIME());
      END;
      COMMIT TRAN;`);
}

/** Token rows from `from` on. Bucket: UTC hour (hourly) or Colombia day. */
export async function readTokens(pool: Pool, from: Date, hourly: boolean): Promise<TokenRow[]> {
  const r = await pool.request().input('from', sql.DateTime2(0), from).query(
    hourly
      ? `SELECT CONVERT(VARCHAR(19), hour_at, 126) + 'Z' AS bucket, machine_code, agent_code, platform, usage_mode, model, account_hash,
           input_tokens, cache_read_tokens, cache_write_5m_tokens, cache_write_1h_tokens, output_tokens, request_count, turn_count
         FROM dbo.agent_usage_hour WITH (NOLOCK) WHERE hour_at >= @from`
      : `SELECT CONVERT(VARCHAR(10), usage_day, 126) AS bucket, machine_code, agent_code, platform, usage_mode, model, account_hash,
           input_tokens, cache_read_tokens, cache_write_5m_tokens, cache_write_1h_tokens, output_tokens, request_count, turn_count
         FROM dbo.agent_usage_day WITH (NOLOCK) WHERE usage_day >= CAST(DATEADD(HOUR, -5, @from) AS DATE)`
  );
  return r.recordset.map((x) => ({
    bucket: String(x.bucket),
    machine: x.machine_code,
    agent: x.agent_code,
    platform: x.platform,
    mode: x.usage_mode,
    model: x.model,
    accountHash: x.account_hash || null,
    input: Number(x.input_tokens),
    cacheRead: Number(x.cache_read_tokens),
    cacheWrite5m: Number(x.cache_write_5m_tokens),
    cacheWrite1h: Number(x.cache_write_1h_tokens),
    output: Number(x.output_tokens),
    requests: Number(x.request_count),
    turns: Number(x.turn_count),
  }));
}

/** Last sample of each agent (last 30 minutes). */
export async function readCurrentMachines(pool: Pool): Promise<MachineRow[]> {
  const r = await pool.request().query(`
    SELECT s.* FROM dbo.agent_usage_sample s WITH (NOLOCK)
    JOIN (SELECT machine_code, MAX(sampled_at) AS last_at FROM dbo.agent_usage_sample WITH (NOLOCK)
          WHERE sampled_at >= DATEADD(MINUTE, -30, SYSUTCDATETIME()) GROUP BY machine_code) l
      ON l.machine_code = s.machine_code AND l.last_at = s.sampled_at`);
  return r.recordset.map((x) => ({
    machine: x.machine_code,
    agent: x.agent_code,
    platform: x.platform,
    isShared: Boolean(x.is_shared),
    isOnline: Boolean(x.is_online),
    memBytes: Number(x.mem_bytes),
    sharedMemBytes: Number(x.shared_mem_bytes),
    cpuPct: x.cpu_pct == null ? null : Number(x.cpu_pct),
    sharedCpuPct: Number(x.shared_cpu_pct),
    processes: Number(x.process_count),
    accountHash: x.account_hash?.trim() || null,
  }));
}

/** Average memory (own + share) and CPU per bucket and agent. */
export async function readMemorySeries(pool: Pool, from: Date, hourly: boolean): Promise<MemoryPoint[]> {
  const r = await pool.request().input('from', sql.DateTime2(0), from).query(
    hourly
      ? `SELECT CONVERT(VARCHAR(13), sampled_at, 126) + ':00:00Z' AS bucket, agent_code, platform, AVG(mem_bytes + shared_mem_bytes) AS mem,
           AVG(mem_bytes) AS own_mem,
           AVG(cpu_pct + shared_cpu_pct) AS cpu
         FROM dbo.agent_usage_sample WITH (NOLOCK) WHERE sampled_at >= @from
         GROUP BY CONVERT(VARCHAR(13), sampled_at, 126), agent_code, platform`
      : `SELECT CONVERT(VARCHAR(10), usage_day, 126) AS bucket, agent_code, platform, AVG(mem_avg_bytes + shared_mem_avg_bytes) AS mem,
           AVG(mem_avg_bytes) AS own_mem,
           AVG(cpu_avg_pct) AS cpu
         FROM dbo.agent_usage_sample_day WITH (NOLOCK) WHERE usage_day >= CAST(DATEADD(HOUR, -5, @from) AS DATE)
         GROUP BY usage_day, agent_code, platform`
  );
  return r.recordset.map((x) => ({
    bucket: x.bucket,
    agent: x.agent_code,
    platform: x.platform,
    memBytes: Number(x.mem),
    ownMemBytes: Number(x.own_mem),
    cpuPct: x.cpu == null ? null : Number(x.cpu),
  }));
}

/**
 * Real use in SynerLink since `from`: messages of people that the agent answered on the same day in the
 * same conversation (direct chats and projects). conversations = conversation-days with an answer.
 */
export async function readRealUse(pool: Pool, from: Date): Promise<RealUseRow[]> {
  const r = await pool.request().input('from', sql.DateTime2(0), from).query(`
    SELECT m.id_conversation, CAST(DATEADD(HOUR, -5, m.created_at) AS DATE) AS usage_day, m.role, m.id_user_author,
      COALESCE(m.id_agent_author, c.id_agent) AS id_agent
    INTO #message
    FROM dbo.chat_conversation c WITH (NOLOCK)
    JOIN dbo.chat_message m WITH (NOLOCK) ON m.id_conversation = c.id
    WHERE c.last_message_at >= @from AND m.created_at >= @from AND m.event_type IS NULL;
    SELECT a.code, COUNT_BIG(*) AS messages, COUNT(DISTINCT u.id_user_author) AS people,
      COUNT(DISTINCT CONCAT(u.id_conversation, '-', u.usage_day)) AS conversations
    FROM #message u
    JOIN (SELECT DISTINCT id_conversation, usage_day, id_agent FROM #message WHERE role <> 'user' AND id_agent IS NOT NULL) r
      ON r.id_conversation = u.id_conversation AND r.usage_day = u.usage_day
    JOIN dbo.agent a WITH (NOLOCK) ON a.id_agent = r.id_agent
    WHERE u.role = 'user' AND u.id_user_author IS NOT NULL
    GROUP BY a.code;`);
  return r.recordset.map((x) => ({
    agent: x.code,
    messages: Number(x.messages),
    people: Number(x.people),
    conversations: Number(x.conversations),
  }));
}

export async function readAgents(pool: Pool): Promise<AgentInfo[]> {
  const r = await pool.request().query('SELECT code, display_name FROM dbo.agent WITH (NOLOCK)');
  return r.recordset.map((x) => ({ code: x.code, name: x.display_name }));
}

/** Quota of each agent (published by its project bridge) and the license of its account. */
export async function readAccounts(pool: Pool): Promise<{ quotas: AccountQuotaRow[]; licenses: Map<string, string> }> {
  const r = await pool.request().query(`
    SELECT a.code, q.utilization_7d, q.reset_7d, q.utilization_5h, q.reset_5h, q.measured_at
    FROM dbo.chat_agent_quota q WITH (NOLOCK) JOIN dbo.agent a WITH (NOLOCK) ON a.id_agent = q.id_agent
    WHERE q.measured_at >= DATEADD(HOUR, -6, SYSUTCDATETIME());`);
  let licenses = new Map<string, string>();
  try {
    const l = await pool.request().query(`
      SELECT t.huella AS token_hash, l.codigo AS license_code FROM dbo.ai_license_token t WITH (NOLOCK)
      JOIN dbo.ai_license l WITH (NOLOCK) ON l.id_license = t.id_license`);
    licenses = new Map(l.recordset.map((x) => [String(x.token_hash).trim(), String(x.license_code).trim()]));
  } catch (e) {
    if (!isMissingTable(e)) throw e;
  }
  const iso = (v: unknown) => (v instanceof Date ? v.toISOString() : null);
  return {
    licenses,
    quotas: r.recordset.map((x) => ({
      agent: x.code,
      weekPct: x.utilization_7d == null ? null : Number(x.utilization_7d),
      weekResetAt: iso(x.reset_7d),
      fiveHourPct: x.utilization_5h == null ? null : Number(x.utilization_5h),
      fiveHourResetAt: iso(x.reset_5h),
      measuredAt: iso(x.measured_at),
    })),
  };
}

export async function readCollectors(pool: Pool): Promise<CollectorRow[]> {
  const r = await pool.request().query('SELECT * FROM dbo.agent_usage_collector WITH (NOLOCK) ORDER BY machine_code');
  return r.recordset.map((x) => ({
    machine: x.machine_code,
    version: x.version,
    lastSeenAt: new Date(x.last_seen_at).toISOString(),
    cpuMs: Number(x.cpu_ms),
    wallMs: Number(x.wall_ms),
    maxRssBytes: Number(x.max_rss_bytes),
    bytesRead: Number(x.bytes_read),
    backlogBytes: Number(x.backlog_bytes),
    skipped: Number(x.skipped_events),
  }));
}
