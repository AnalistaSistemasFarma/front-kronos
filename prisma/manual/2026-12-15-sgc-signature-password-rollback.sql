/*
  ROLLBACK — SGC documentary · personal signature password (2026-12-15). Deploy the previous CODE first.
  Dropping the table removes the signature passwords (Microsoft users could not sign until the code
  is redeployed): refuses if there are rows unless
  EXEC sp_set_session_context N'sgc_signature_password_rollback_accepts_loss', 1;
*/
SET XACT_ABORT ON;
SET NOCOUNT ON;
SET LOCK_TIMEOUT 5000;

IF DB_NAME() NOT IN (N'KRONOSDB', N'KRONOSDB_PRUEBAS')
  THROW 51114, N'Unexpected database: this rollback only runs on KRONOSDB or KRONOSDB_PRUEBAS.', 1;

DECLARE @n INT = 0;
IF OBJECT_ID(N'sgc.signature_password', N'U') IS NOT NULL
  EXEC sp_executesql N'SELECT @n = COUNT(*) FROM sgc.signature_password', N'@n INT OUTPUT', @n = @n OUTPUT;
SELECT DB_NAME() AS db, 'before' AS moment, @n AS signature_passwords;
IF @n > 0 AND ISNULL(CAST(SESSION_CONTEXT(N'sgc_signature_password_rollback_accepts_loss') AS INT), 0) <> 1
  THROW 51115, N'There are signature passwords: set sgc_signature_password_rollback_accepts_loss to confirm.', 1;

BEGIN TRY
  BEGIN TRANSACTION;
  IF OBJECT_ID(N'sgc.signature_password_insert_only', N'TR') IS NOT NULL DROP TRIGGER [sgc].[signature_password_insert_only];
  IF OBJECT_ID(N'sgc.signature_password', N'U') IS NOT NULL DROP TABLE [sgc].[signature_password];
  COMMIT TRANSACTION;
END TRY
BEGIN CATCH
  IF @@TRANCOUNT > 0 ROLLBACK TRANSACTION;
  THROW;
END CATCH;
SELECT DB_NAME() AS db, 'after' AS moment, OBJECT_ID(N'sgc.signature_password', N'U') AS signature_password_table;
