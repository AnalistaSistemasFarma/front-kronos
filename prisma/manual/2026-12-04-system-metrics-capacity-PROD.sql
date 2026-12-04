/*
  MANUAL STEP (PROD) — Monitor del sistema: capacity semaphore, head-blocker capture and weekly report. 2026-12-04.
  DATABASE: KRONOSDB (the script stops on any other database).

  WHY: on 2026-12-04 (12:10 and 14:06 COT) parallel UPDATE chat_message SET read_at blocked KRONOSDB and the
  database did not keep the head blocker. Approved by Nicolás Rivera (SynerLink prod conv 1 msg 46730).

  WHAT IT DOES (idempotent; it only creates what is missing; no business table is touched):
    ALTER  system_metric_db            + page_life_expectancy_s INT NULL (metadata-only, no data rewrite).
    NEW    system_metric_db_blocker    head blockers and open transactions > 60 s (1-minute probe), 30 days.
    NEW    system_metric_db_volume     free space of C:, E:... of the database server (hourly), 90 days.
    NEW    system_metric_db_query      top 10 statements by logical reads (hourly), 30 days.
    NEW    system_metric_growth_month  rows created per month: users, chat messages, requests (nightly).
  Alerts reuse dbo.system_metric_alert and dbo.system_metric_alert_subscriber (no new alert table).
  Single batch, XACT_ABORT ON, LOCK_TIMEOUT 5000, validation with ROLLBACK + THROW, COMMIT.

  LOCKS: the ALTER takes a schema lock on system_metric_db (written once every 5 minutes by the monitor)
  for milliseconds. LOCK_TIMEOUT 5000 stops the script instead of waiting. No other table is touched.
  ORDER: before or after the code. Without the objects the code shows a notice and pauses the capture.
  HOW TO RUN: night window (after 19:00 COT), SSMS (F5) or the node runner of the deploy package. BEFORE: COPY_ONLY backup.
  ROLLBACK: prisma/manual/2026-12-04-system-metrics-capacity-rollback.sql
*/

SET NOCOUNT ON;
SET LOCK_TIMEOUT 5000;

IF DB_NAME() <> N'KRONOSDB'
  THROW 53140, N'Unexpected database: this script is only for KRONOSDB.', 1;

IF OBJECT_ID(N'dbo.system_metric_db', N'U') IS NULL
  THROW 53141, N'dbo.system_metric_db does not exist: run 2026-10-05-system-metrics.sql first.', 1;

SET XACT_ABORT ON;

BEGIN TRANSACTION;

-- 1. Page life expectancy in the 5-minute database sample (nullable: metadata-only change).
IF COL_LENGTH(N'dbo.system_metric_db', N'page_life_expectancy_s') IS NULL
  ALTER TABLE dbo.system_metric_db ADD page_life_expectancy_s INT NULL;

-- 2. Head blockers and long open transactions (1-minute probe; rows only when something happens).
IF OBJECT_ID(N'dbo.system_metric_db_blocker', N'U') IS NULL
BEGIN
  CREATE TABLE dbo.system_metric_db_blocker (
    id            BIGINT IDENTITY(1,1) NOT NULL CONSTRAINT PK_system_metric_db_blocker PRIMARY KEY NONCLUSTERED,
    sampled_at    DATETIME2(0)  NOT NULL,
    kind          VARCHAR(10)   NOT NULL,
    session_id    INT           NOT NULL,
    chain_depth   INT           NOT NULL CONSTRAINT DF_system_metric_db_blocker_depth DEFAULT 0,
    blocked_count INT           NOT NULL CONSTRAINT DF_system_metric_db_blocker_blocked DEFAULT 0,
    max_wait_ms   INT           NOT NULL CONSTRAINT DF_system_metric_db_blocker_wait DEFAULT 0,
    login_name    NVARCHAR(128) NULL,
    host_name     NVARCHAR(128) NULL,
    program_name  NVARCHAR(128) NULL,
    command       NVARCHAR(32)  NULL,
    status        NVARCHAR(30)  NULL,
    wait_type     NVARCHAR(60)  NULL,
    open_tran     INT           NULL,
    open_tran_s   INT           NULL,
    database_name NVARCHAR(128) NULL,
    sql_text      NVARCHAR(400) NULL,
    CONSTRAINT CK_system_metric_db_blocker_kind CHECK (kind IN ('blocker', 'open_tx'))
  );
  CREATE CLUSTERED INDEX IX_system_metric_db_blocker_at ON dbo.system_metric_db_blocker (sampled_at);
END;

-- 3. Free space of the database server volumes (hourly).
IF OBJECT_ID(N'dbo.system_metric_db_volume', N'U') IS NULL
BEGIN
  CREATE TABLE dbo.system_metric_db_volume (
    id          BIGINT IDENTITY(1,1) NOT NULL CONSTRAINT PK_system_metric_db_volume PRIMARY KEY NONCLUSTERED,
    sampled_at  DATETIME2(0) NOT NULL,
    mount_point NVARCHAR(64) NOT NULL,
    total_mb    BIGINT       NOT NULL,
    free_mb     BIGINT       NOT NULL
  );
  CREATE CLUSTERED INDEX IX_system_metric_db_volume_at ON dbo.system_metric_db_volume (sampled_at);
END;

-- 4. Top 10 statements by logical reads (hourly snapshot of the plan cache).
IF OBJECT_ID(N'dbo.system_metric_db_query', N'U') IS NULL
BEGIN
  CREATE TABLE dbo.system_metric_db_query (
    id                  BIGINT IDENTITY(1,1) NOT NULL CONSTRAINT PK_system_metric_db_query PRIMARY KEY NONCLUSTERED,
    sampled_at          DATETIME2(0)  NOT NULL,
    rank_no             TINYINT       NOT NULL,
    query_hash          VARCHAR(18)   NOT NULL,
    statement           NVARCHAR(400) NULL,
    executions          BIGINT        NOT NULL,
    total_logical_reads BIGINT        NOT NULL,
    avg_logical_reads   FLOAT         NOT NULL,
    total_cpu_ms        BIGINT        NOT NULL
  );
  CREATE CLUSTERED INDEX IX_system_metric_db_query_at ON dbo.system_metric_db_query (sampled_at);
  CREATE NONCLUSTERED INDEX IX_system_metric_db_query_hash ON dbo.system_metric_db_query (query_hash, sampled_at) INCLUDE (avg_logical_reads);
END;

-- 5. Rows created per month (users, chat messages, requests), computed at night.
IF OBJECT_ID(N'dbo.system_metric_growth_month', N'U') IS NULL
BEGIN
  CREATE TABLE dbo.system_metric_growth_month (
    month_start DATE         NOT NULL,
    metric      VARCHAR(20)  NOT NULL,
    value       BIGINT       NOT NULL,
    computed_at DATETIME2(0) NOT NULL,
    CONSTRAINT PK_system_metric_growth_month PRIMARY KEY CLUSTERED (month_start, metric),
    CONSTRAINT CK_system_metric_growth_month_metric CHECK (metric IN ('users', 'messages', 'requests'))
  );
END;

-- Validation: the column and the 4 tables must exist; otherwise nothing stays.
IF COL_LENGTH(N'dbo.system_metric_db', N'page_life_expectancy_s') IS NULL
   OR OBJECT_ID(N'dbo.system_metric_db_blocker', N'U') IS NULL
   OR OBJECT_ID(N'dbo.system_metric_db_volume', N'U') IS NULL
   OR OBJECT_ID(N'dbo.system_metric_db_query', N'U') IS NULL
   OR OBJECT_ID(N'dbo.system_metric_growth_month', N'U') IS NULL
   OR NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_system_metric_db_blocker_at'
                  AND object_id = OBJECT_ID(N'dbo.system_metric_db_blocker'))
BEGIN
  ROLLBACK TRANSACTION;
  THROW 53142, N'Validation failed: capacity objects are incomplete. Nothing was changed.', 1;
END;

COMMIT TRANSACTION;

SELECT DB_NAME() AS [database],
       COL_LENGTH(N'dbo.system_metric_db', N'page_life_expectancy_s') AS ple_column_bytes,
       (SELECT COUNT(*) FROM sys.tables WHERE name IN (N'system_metric_db_blocker', N'system_metric_db_volume',
         N'system_metric_db_query', N'system_metric_growth_month')) AS capacity_tables;
