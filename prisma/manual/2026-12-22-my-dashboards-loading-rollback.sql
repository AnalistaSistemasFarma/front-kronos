/*
  ROLLBACK of 2026-12-22-my-dashboards-loading. The tables hold only copies and measurements:
  dropping them loses nothing that cannot be read again. Run it after reverting the code (with the
  new code and no tables, the dashboards keep results in memory and look again every 5 minutes).
*/
SET NOCOUNT ON;
SET XACT_ABORT ON;
SET LOCK_TIMEOUT 5000;

IF DB_NAME() NOT IN (N'KRONOSDB', N'KRONOSDB_PRUEBAS', N'kronos_ci')
  THROW 53243, N'Unexpected database for this script.', 1;

BEGIN TRANSACTION;
DROP TABLE IF EXISTS dbo.dashboard_fact_slice;
DROP TABLE IF EXISTS dbo.dashboard_load_lease;
DROP TABLE IF EXISTS dbo.dashboard_load_stat;
IF EXISTS (SELECT 1 FROM sys.tables WHERE name IN (N'dashboard_fact_slice', N'dashboard_load_lease', N'dashboard_load_stat'))
BEGIN
  ROLLBACK TRANSACTION;
  THROW 53244, N'Validation failed: nothing was changed.', 1;
END;
COMMIT TRANSACTION;
SELECT @@TRANCOUNT AS open_transactions;
