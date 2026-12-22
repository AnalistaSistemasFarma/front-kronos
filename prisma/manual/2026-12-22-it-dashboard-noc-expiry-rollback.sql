/*
  ROLLBACK of 2026-12-22-it-dashboard-noc-expiry (TEST or PRODUCTION). It DELETES the dates typed by people.
  Run it only after going back to the previous code; normally the column can stay (the old code ignores it).
*/
SET NOCOUNT ON;
SET XACT_ABORT ON;
SET LOCK_TIMEOUT 5000;

IF DB_NAME() NOT IN (N'KRONOSDB', N'KRONOSDB_PRUEBAS', N'kronos_ci') THROW 53504, N'Unexpected database for this script.', 1;

BEGIN TRANSACTION;
IF COL_LENGTH(N'dbo.it_noc_target', N'expires_on') IS NOT NULL
  EXEC (N'ALTER TABLE dbo.it_noc_target DROP COLUMN expires_on;');
IF COL_LENGTH(N'dbo.it_noc_target', N'expires_on') IS NOT NULL
BEGIN
  ROLLBACK TRANSACTION;
  THROW 53505, N'Validation failed: nothing was changed.', 1;
END;
COMMIT TRANSACTION;
SELECT @@TRANCOUNT AS open_transactions;
