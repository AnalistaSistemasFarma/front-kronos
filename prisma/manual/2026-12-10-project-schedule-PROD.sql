/*
  MANUAL STEP (PROD) — NOT EXECUTED; requires Nicolás Rivera's authorization and a deploy window — Projects: dates, status, progress and health (portfolio Gantt). 2026-12-10.
  DATABASE: KRONOSDB (production). The script stops on any other database.
  BEFORE: COPY_ONLY backup. Run OUTSIDE business hours (7:00-19:00): ALTER TABLE takes a schema lock on chat_project.
  Requested by Nicolás Rivera, SynerLink conversation 1, message 50082 (2026-12-10).

  WHAT IT DOES (idempotent; it only adds what is missing, no data changes):
    New columns on dbo.chat_project:
      start_date            DATE          project start (required by the API on create)
      planned_end_date      DATE          planned end (required by the API on create)
      actual_end_date       DATE          real end, set when the project is finished or cancelled
      status                NVARCHAR(20)  planned | in_progress | on_hold | finished | cancelled (default in_progress)
      progress_override     TINYINT       manual progress 0-100; NULL = computed from the schedule tasks
      dates_suggested       BIT           1 = dates were suggested by the backfill and nobody confirmed them yet
      schedule_updated_by   NVARCHAR(320) who last changed dates/status (user id)
      schedule_updated_at   DATETIME2     when (UTC)
    CHECK constraints: status values, progress 0-100, planned end >= start, actual end >= start.
    The dates stay NULL for existing projects: run 2026-12-10-project-schedule-backfill-PROD.sql next.

  ORDER: BEFORE the code (Prisma reads these columns).
  SQL RULE 2026-11-25: one batch, XACT_ABORT, LOCK_TIMEOUT 5000, automatic validation
  (ROLLBACK + THROW on mismatch; COMMIT otherwise). No transaction is left open.
  ROLLBACK: prisma/manual/2026-12-10-project-schedule-rollback.sql (only AFTER the code is rolled back).
*/
SET NOCOUNT ON;
SET XACT_ABORT ON;
SET LOCK_TIMEOUT 5000;

IF DB_NAME() <> N'KRONOSDB'
  THROW 53140, N'Unexpected database: this script is only for KRONOSDB (production).', 1;

IF OBJECT_ID(N'dbo.chat_project', N'U') IS NULL
  THROW 53141, N'The chat_project table is missing: the Projects module scripts must run first.', 1;

BEGIN TRANSACTION;

IF COL_LENGTH(N'dbo.chat_project', N'start_date') IS NULL
  ALTER TABLE dbo.chat_project ADD start_date DATE NULL;
IF COL_LENGTH(N'dbo.chat_project', N'planned_end_date') IS NULL
  ALTER TABLE dbo.chat_project ADD planned_end_date DATE NULL;
IF COL_LENGTH(N'dbo.chat_project', N'actual_end_date') IS NULL
  ALTER TABLE dbo.chat_project ADD actual_end_date DATE NULL;
IF COL_LENGTH(N'dbo.chat_project', N'status') IS NULL
  ALTER TABLE dbo.chat_project ADD status NVARCHAR(20) NOT NULL CONSTRAINT chat_project_status_df DEFAULT (N'in_progress');
IF COL_LENGTH(N'dbo.chat_project', N'progress_override') IS NULL
  ALTER TABLE dbo.chat_project ADD progress_override TINYINT NULL;
IF COL_LENGTH(N'dbo.chat_project', N'dates_suggested') IS NULL
  ALTER TABLE dbo.chat_project ADD dates_suggested BIT NOT NULL CONSTRAINT chat_project_dates_suggested_df DEFAULT (0);
IF COL_LENGTH(N'dbo.chat_project', N'schedule_updated_by') IS NULL
  ALTER TABLE dbo.chat_project ADD schedule_updated_by NVARCHAR(320) NULL;
IF COL_LENGTH(N'dbo.chat_project', N'schedule_updated_at') IS NULL
  ALTER TABLE dbo.chat_project ADD schedule_updated_at DATETIME2 NULL;

-- The constraints reference the new columns: dynamic SQL so the batch compiles before they exist.
IF OBJECT_ID(N'dbo.chat_project_status_ck', N'C') IS NULL
  EXEC(N'ALTER TABLE dbo.chat_project WITH CHECK ADD CONSTRAINT chat_project_status_ck
    CHECK (status IN (N''planned'', N''in_progress'', N''on_hold'', N''finished'', N''cancelled''));');
IF OBJECT_ID(N'dbo.chat_project_progress_override_ck', N'C') IS NULL
  EXEC(N'ALTER TABLE dbo.chat_project WITH CHECK ADD CONSTRAINT chat_project_progress_override_ck
    CHECK (progress_override IS NULL OR progress_override BETWEEN 0 AND 100);');
IF OBJECT_ID(N'dbo.chat_project_planned_end_ck', N'C') IS NULL
  EXEC(N'ALTER TABLE dbo.chat_project WITH CHECK ADD CONSTRAINT chat_project_planned_end_ck
    CHECK (planned_end_date IS NULL OR start_date IS NULL OR planned_end_date >= start_date);');
IF OBJECT_ID(N'dbo.chat_project_actual_end_ck', N'C') IS NULL
  EXEC(N'ALTER TABLE dbo.chat_project WITH CHECK ADD CONSTRAINT chat_project_actual_end_ck
    CHECK (actual_end_date IS NULL OR start_date IS NULL OR actual_end_date >= start_date);');

-- Validation: 8 columns and 4 constraints, or nothing stays.
DECLARE @columns INT = (
  SELECT COUNT(*) FROM sys.columns
  WHERE object_id = OBJECT_ID(N'dbo.chat_project')
    AND name IN (N'start_date', N'planned_end_date', N'actual_end_date', N'status', N'progress_override',
                 N'dates_suggested', N'schedule_updated_by', N'schedule_updated_at'));
DECLARE @checks INT = (
  SELECT COUNT(*) FROM sys.check_constraints
  WHERE parent_object_id = OBJECT_ID(N'dbo.chat_project')
    AND name IN (N'chat_project_status_ck', N'chat_project_progress_override_ck', N'chat_project_planned_end_ck', N'chat_project_actual_end_ck'));

IF @columns <> 8 OR @checks <> 4
BEGIN
  ROLLBACK TRANSACTION;
  THROW 53142, N'Validation failed: the project schedule columns or constraints are incomplete. Nothing was changed.', 1;
END;

COMMIT TRANSACTION;

SELECT DB_NAME() AS [database], @columns AS schedule_columns, @checks AS schedule_checks, @@TRANCOUNT AS open_transactions;
