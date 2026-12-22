/*
  ROLLBACK of 2026-12-22-purchase-cycle-snapshot (TEST or PRODUCTION): removes the two jobs and the
  three tables. The data is a copy of SAP and can be read again. The dashboards that use
  purchase_cycle show a notice until the tables exist again.
*/
SET NOCOUNT ON; SET XACT_ABORT ON; SET LOCK_TIMEOUT 5000;
IF DB_NAME() NOT IN (N'KRONOSDB_PRUEBAS', N'KRONOSDB', N'kronos_ci') THROW 53423, N'Unexpected database.', 1;
BEGIN TRANSACTION;
IF OBJECT_ID(N'dbo.scheduled_job_run', N'U') IS NOT NULL
  DELETE r FROM dbo.scheduled_job_run r JOIN dbo.scheduled_job j ON j.id = r.id_job WHERE j.job_type = N'purchase_cycle_refresh';
DELETE FROM dbo.scheduled_job WHERE job_type = N'purchase_cycle_refresh';
DROP TABLE IF EXISTS dbo.purchase_cycle_chain;
DROP TABLE IF EXISTS dbo.purchase_cycle_document;
DROP TABLE IF EXISTS dbo.purchase_cycle_sync;
IF EXISTS (SELECT 1 FROM sys.tables WHERE name LIKE N'purchase[_]cycle[_]%')
BEGIN ROLLBACK TRANSACTION; THROW 53424, N'Validation failed. Nothing was changed.', 1; END;
COMMIT TRANSACTION;
SELECT N'purchase cycle snapshot removed' AS result;
