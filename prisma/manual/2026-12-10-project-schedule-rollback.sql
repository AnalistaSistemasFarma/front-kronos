/*
  ROLLBACK — Projects: dates, status, progress and health. 2026-12-10.
  Works on KRONOSDB_PRUEBAS, kronos_ci or KRONOSDB. Run it ONLY AFTER the code is rolled back
  (the code reads these columns through Prisma).
  Drops the 8 schedule columns of dbo.chat_project with their defaults and CHECK constraints.
  The dates, statuses and manual progress values are lost. BEFORE: COPY_ONLY backup.
  SQL RULE 2026-11-25: one batch, XACT_ABORT, LOCK_TIMEOUT 5000, validation then COMMIT or ROLLBACK + THROW.
*/
SET NOCOUNT ON;
SET XACT_ABORT ON;
SET LOCK_TIMEOUT 5000;

IF DB_NAME() NOT IN (N'KRONOSDB_PRUEBAS', N'kronos_ci', N'KRONOSDB')
  THROW 53160, N'Unexpected database.', 1;

BEGIN TRANSACTION;

IF OBJECT_ID(N'dbo.chat_project_status_ck', N'C') IS NOT NULL ALTER TABLE dbo.chat_project DROP CONSTRAINT chat_project_status_ck;
IF OBJECT_ID(N'dbo.chat_project_progress_override_ck', N'C') IS NOT NULL ALTER TABLE dbo.chat_project DROP CONSTRAINT chat_project_progress_override_ck;
IF OBJECT_ID(N'dbo.chat_project_planned_end_ck', N'C') IS NOT NULL ALTER TABLE dbo.chat_project DROP CONSTRAINT chat_project_planned_end_ck;
IF OBJECT_ID(N'dbo.chat_project_actual_end_ck', N'C') IS NOT NULL ALTER TABLE dbo.chat_project DROP CONSTRAINT chat_project_actual_end_ck;
IF OBJECT_ID(N'dbo.chat_project_status_df', N'D') IS NOT NULL ALTER TABLE dbo.chat_project DROP CONSTRAINT chat_project_status_df;
IF OBJECT_ID(N'dbo.chat_project_dates_suggested_df', N'D') IS NOT NULL ALTER TABLE dbo.chat_project DROP CONSTRAINT chat_project_dates_suggested_df;

IF COL_LENGTH(N'dbo.chat_project', N'start_date') IS NOT NULL ALTER TABLE dbo.chat_project DROP COLUMN start_date;
IF COL_LENGTH(N'dbo.chat_project', N'planned_end_date') IS NOT NULL ALTER TABLE dbo.chat_project DROP COLUMN planned_end_date;
IF COL_LENGTH(N'dbo.chat_project', N'actual_end_date') IS NOT NULL ALTER TABLE dbo.chat_project DROP COLUMN actual_end_date;
IF COL_LENGTH(N'dbo.chat_project', N'status') IS NOT NULL ALTER TABLE dbo.chat_project DROP COLUMN status;
IF COL_LENGTH(N'dbo.chat_project', N'progress_override') IS NOT NULL ALTER TABLE dbo.chat_project DROP COLUMN progress_override;
IF COL_LENGTH(N'dbo.chat_project', N'dates_suggested') IS NOT NULL ALTER TABLE dbo.chat_project DROP COLUMN dates_suggested;
IF COL_LENGTH(N'dbo.chat_project', N'schedule_updated_by') IS NOT NULL ALTER TABLE dbo.chat_project DROP COLUMN schedule_updated_by;
IF COL_LENGTH(N'dbo.chat_project', N'schedule_updated_at') IS NOT NULL ALTER TABLE dbo.chat_project DROP COLUMN schedule_updated_at;

DECLARE @left INT = (
  SELECT COUNT(*) FROM sys.columns
  WHERE object_id = OBJECT_ID(N'dbo.chat_project')
    AND name IN (N'start_date', N'planned_end_date', N'actual_end_date', N'status', N'progress_override',
                 N'dates_suggested', N'schedule_updated_by', N'schedule_updated_at'));
IF @left <> 0
BEGIN
  ROLLBACK TRANSACTION;
  THROW 53161, N'Validation failed: some schedule columns are still there. Nothing was changed.', 1;
END;

COMMIT TRANSACTION;

SELECT DB_NAME() AS [database], @left AS schedule_columns_left, @@TRANCOUNT AS open_transactions;
