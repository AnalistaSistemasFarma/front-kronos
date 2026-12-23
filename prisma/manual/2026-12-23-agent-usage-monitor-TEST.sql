/*
  MANUAL STEP (TEST) - Monitor del sistema: tab "Agentes" (consumption of each AI agent). 2026-12-23.
  DATABASE: KRONOSDB_PRUEBAS (the script stops on any other database).

  WHAT IT DOES (additive and idempotent): creates 5 NEW tables, agent_usage_sample, agent_usage_sample_day,
  agent_usage_hour, agent_usage_day and agent_usage_collector. No existing table is read or changed.
  Numbers only: no conversation text, no token, no e-mail (the account is 12 hex of a SHA-256).
  Retention (done by the app): 90 days for samples and hours, 2 years for days.
  Alerts reuse dbo.system_metric_alert.

  LOCKS: none on existing tables. LOCK_TIMEOUT 5000. Single batch, XACT_ABORT ON, validation with
  ROLLBACK + THROW, COMMIT.
  ORDER: before or after the code. Without the tables the tab shows a notice and the ingest answers 503.
  ROLLBACK: prisma/manual/2026-12-23-agent-usage-monitor-rollback.sql
*/

SET NOCOUNT ON;
SET LOCK_TIMEOUT 5000;

IF DB_NAME() NOT IN (N'KRONOSDB_PRUEBAS', N'kronos_ci')
  THROW 53230, N'Unexpected database: this script is only for KRONOSDB_PRUEBAS.', 1;

SET XACT_ABORT ON;

BEGIN TRANSACTION;

-- 1. Machine sample per agent (every 5 minutes, 90 days). Shared trees have is_shared = 1.
IF OBJECT_ID(N'dbo.agent_usage_sample', N'U') IS NULL
  CREATE TABLE dbo.agent_usage_sample (
    sampled_at       DATETIME2(0)  NOT NULL,
    machine_code     VARCHAR(40)   NOT NULL,
    agent_code       VARCHAR(60)   NOT NULL,
    platform         VARCHAR(12)   NOT NULL,
    is_shared        BIT           NOT NULL,
    is_online        BIT           NOT NULL,
    mem_bytes        BIGINT        NOT NULL,
    shared_mem_bytes BIGINT        NOT NULL,
    cpu_pct          DECIMAL(8,2)  NULL,
    shared_cpu_pct   DECIMAL(8,2)  NOT NULL,
    process_count    INT           NOT NULL,
    account_hash     CHAR(12)      NULL,
    CONSTRAINT PK_agent_usage_sample PRIMARY KEY CLUSTERED (sampled_at, machine_code, agent_code, platform)
  );

-- 2. Daily summary of the samples (Colombia day, 2 years).
IF OBJECT_ID(N'dbo.agent_usage_sample_day', N'U') IS NULL
  CREATE TABLE dbo.agent_usage_sample_day (
    usage_day     DATE          NOT NULL,
    machine_code  VARCHAR(40)   NOT NULL,
    agent_code    VARCHAR(60)   NOT NULL,
    platform      VARCHAR(12)   NOT NULL,
    is_shared     BIT           NOT NULL,
    sample_count  INT           NOT NULL,
    online_count  INT           NOT NULL,
    mem_avg_bytes BIGINT        NOT NULL,
    mem_max_bytes BIGINT        NOT NULL,
    shared_mem_avg_bytes BIGINT NOT NULL,
    cpu_avg_pct   DECIMAL(8,2)  NULL,
    process_avg   DECIMAL(8,1)  NOT NULL,
    CONSTRAINT PK_agent_usage_sample_day PRIMARY KEY CLUSTERED (usage_day, machine_code, agent_code, platform)
  );

-- 3. Tokens per hour (UTC hour, 90 days). Absolute totals: a retry overwrites, it never adds.
IF OBJECT_ID(N'dbo.agent_usage_hour', N'U') IS NULL
  CREATE TABLE dbo.agent_usage_hour (
    hour_at         DATETIME2(0)  NOT NULL,
    machine_code    VARCHAR(40)   NOT NULL,
    agent_code      VARCHAR(60)   NOT NULL,
    platform        VARCHAR(12)   NOT NULL,
    usage_mode      VARCHAR(12)   NOT NULL,
    model           VARCHAR(80)   NOT NULL,
    account_hash    VARCHAR(12)   NOT NULL,
    input_tokens    BIGINT        NOT NULL,
    cache_read_tokens     BIGINT  NOT NULL,
    cache_write_5m_tokens BIGINT  NOT NULL,
    cache_write_1h_tokens BIGINT  NOT NULL,
    output_tokens   BIGINT        NOT NULL,
    request_count   INT           NOT NULL,
    turn_count      INT           NOT NULL,
    CONSTRAINT PK_agent_usage_hour PRIMARY KEY CLUSTERED (hour_at, machine_code, agent_code, platform, usage_mode, model, account_hash)
  );

-- 4. Tokens per day (Colombia day, 2 years).
IF OBJECT_ID(N'dbo.agent_usage_day', N'U') IS NULL
  CREATE TABLE dbo.agent_usage_day (
    usage_day       DATE          NOT NULL,
    machine_code    VARCHAR(40)   NOT NULL,
    agent_code      VARCHAR(60)   NOT NULL,
    platform        VARCHAR(12)   NOT NULL,
    usage_mode      VARCHAR(12)   NOT NULL,
    model           VARCHAR(80)   NOT NULL,
    account_hash    VARCHAR(12)   NOT NULL,
    input_tokens    BIGINT        NOT NULL,
    cache_read_tokens     BIGINT  NOT NULL,
    cache_write_5m_tokens BIGINT  NOT NULL,
    cache_write_1h_tokens BIGINT  NOT NULL,
    output_tokens   BIGINT        NOT NULL,
    request_count   INT           NOT NULL,
    turn_count      INT           NOT NULL,
    CONSTRAINT PK_agent_usage_day PRIMARY KEY CLUSTERED (usage_day, machine_code, agent_code, platform, usage_mode, model, account_hash)
  );

-- 5. Last report of each collector and what the collector itself costs.
IF OBJECT_ID(N'dbo.agent_usage_collector', N'U') IS NULL
  CREATE TABLE dbo.agent_usage_collector (
    machine_code   VARCHAR(40)   NOT NULL CONSTRAINT PK_agent_usage_collector PRIMARY KEY CLUSTERED,
    version        VARCHAR(20)   NOT NULL,
    last_seen_at   DATETIME2(0)  NOT NULL,
    cpu_ms         INT           NOT NULL,
    wall_ms        INT           NOT NULL,
    max_rss_bytes  BIGINT        NOT NULL,
    bytes_read     BIGINT        NOT NULL,
    backlog_bytes  BIGINT        NOT NULL,
    skipped_events INT           NOT NULL
  );

-- Validation: the 5 tables must exist with their primary key.
IF (SELECT COUNT(*) FROM sys.tables t JOIN sys.key_constraints k ON k.parent_object_id = t.object_id AND k.type = 'PK'
    WHERE t.schema_id = SCHEMA_ID(N'dbo') AND t.name IN (N'agent_usage_sample', N'agent_usage_sample_day',
      N'agent_usage_hour', N'agent_usage_day', N'agent_usage_collector')) <> 5
BEGIN
  ROLLBACK TRANSACTION;
  THROW 53231, N'Validation failed: the 5 agent_usage tables are not complete. Nothing was changed.', 1;
END;

COMMIT TRANSACTION;

SELECT DB_NAME() AS [database], name AS [table] FROM sys.tables WHERE name LIKE N'agent[_]usage[_]%' ORDER BY name;
