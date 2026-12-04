/*
  ROLLBACK — Monitor del sistema capacity (prisma/manual/2026-12-04-system-metrics-capacity-*.sql).
  Drops the 4 capacity tables WITH THEIR ROWS and the column system_metric_db.page_life_expectancy_s.
  They hold metrics only (no business data). Alerts already sent stay in dbo.system_metric_alert.
  Before running it, set SYSTEM_CAPACITY_ENABLED=false or roll back the code. If not, the code shows
  a notice and pauses the capture, which is harmless.
  GUARD: only KRONOSDB, KRONOSDB_PRUEBAS or the CI database. Idempotent.
  Single batch, XACT_ABORT ON, LOCK_TIMEOUT 5000, validation with ROLLBACK + THROW, COMMIT.
*/

SET NOCOUNT ON;
SET LOCK_TIMEOUT 5000;

IF DB_NAME() NOT IN (N'KRONOSDB', N'KRONOSDB_PRUEBAS', N'kronos_ci')
  THROW 53143, N'Unexpected database: this rollback only runs on KRONOSDB, KRONOSDB_PRUEBAS or kronos_ci.', 1;

SET XACT_ABORT ON;

BEGIN TRANSACTION;

IF OBJECT_ID(N'dbo.system_metric_growth_month', N'U') IS NOT NULL DROP TABLE dbo.system_metric_growth_month;
IF OBJECT_ID(N'dbo.system_metric_db_query', N'U') IS NOT NULL DROP TABLE dbo.system_metric_db_query;
IF OBJECT_ID(N'dbo.system_metric_db_volume', N'U') IS NOT NULL DROP TABLE dbo.system_metric_db_volume;
IF OBJECT_ID(N'dbo.system_metric_db_blocker', N'U') IS NOT NULL DROP TABLE dbo.system_metric_db_blocker;
IF COL_LENGTH(N'dbo.system_metric_db', N'page_life_expectancy_s') IS NOT NULL
  ALTER TABLE dbo.system_metric_db DROP COLUMN page_life_expectancy_s;

-- Validation: nothing of the capacity script may remain.
IF COL_LENGTH(N'dbo.system_metric_db', N'page_life_expectancy_s') IS NOT NULL
   OR EXISTS (SELECT 1 FROM sys.tables WHERE name IN (N'system_metric_db_blocker', N'system_metric_db_volume',
                N'system_metric_db_query', N'system_metric_growth_month'))
BEGIN
  ROLLBACK TRANSACTION;
  THROW 53144, N'Validation failed: capacity objects still exist. Nothing was changed.', 1;
END;

COMMIT TRANSACTION;

SELECT DB_NAME() AS [database],
       (SELECT COUNT(*) FROM sys.tables WHERE name IN (N'system_metric_db_blocker', N'system_metric_db_volume',
         N'system_metric_db_query', N'system_metric_growth_month')) AS capacity_tables_left;
