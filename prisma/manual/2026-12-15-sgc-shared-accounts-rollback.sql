/*
  REVERSAL — SGC · shared accounts are read-only (2026-12-15, COD-09 / URS-ACC-01). Deploy the previous CODE first.
  Refuses if there is data unless: EXEC sp_set_session_context N'sgc_shared_accounts_rollback_accepts_loss', 1;
*/
SET XACT_ABORT ON;
SET NOCOUNT ON;
SET LOCK_TIMEOUT 5000;

IF DB_NAME() NOT IN (N'KRONOSDB', N'KRONOSDB_PRUEBAS', N'kronos_ci')
  THROW 51594, N'Unexpected database: this reversal only runs on KRONOSDB, KRONOSDB_PRUEBAS or kronos_ci.', 1;

DECLARE @rows INT = 0;
IF OBJECT_ID(N'sgc.shared_account', N'U') IS NOT NULL EXEC sp_executesql N'SELECT @n = COUNT(*) FROM sgc.shared_account', N'@n INT OUTPUT', @n = @rows OUTPUT;
SELECT DB_NAME() AS db, 'before' AS moment, @rows AS shared_account_rows;
IF @rows > 0 AND ISNULL(CAST(SESSION_CONTEXT(N'sgc_shared_accounts_rollback_accepts_loss') AS INT), 0) <> 1
  THROW 51595, N'There are shared-account rows: set sgc_shared_accounts_rollback_accepts_loss to confirm.', 1;

BEGIN TRY
  BEGIN TRANSACTION;
  IF OBJECT_ID(N'sgc.shared_account_guard', N'TR') IS NOT NULL DROP TRIGGER [sgc].[shared_account_guard];
  IF OBJECT_ID(N'sgc.shared_account', N'U') IS NOT NULL DROP TABLE [sgc].[shared_account];
  COMMIT TRANSACTION;
END TRY
BEGIN CATCH
  IF @@TRANCOUNT > 0 ROLLBACK TRANSACTION;
  THROW;
END CATCH;

SELECT DB_NAME() AS db, 'after' AS moment, OBJECT_ID(N'sgc.shared_account', N'U') AS shared_account_table;
