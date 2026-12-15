/*
  ROLLBACK — Biomedical engineering · customer signature (2026-12-15). Deploy the previous CODE first.
  Refuses if there are signatures unless: EXEC sp_set_session_context N'biomed_client_signature_rollback_accepts_loss', 1;
*/
SET XACT_ABORT ON;
SET NOCOUNT ON;
SET LOCK_TIMEOUT 5000;

IF DB_NAME() NOT IN (N'KRONOSDB', N'KRONOSDB_PRUEBAS', N'kronos_ci')
  THROW 51993, N'Unexpected database: this rollback only runs on KRONOSDB, KRONOSDB_PRUEBAS or kronos_ci.', 1;

DECLARE @n INT = 0;
IF OBJECT_ID(N'dbo.biomed_client_signature', N'U') IS NOT NULL
  EXEC sp_executesql N'SELECT @n = COUNT(*) FROM dbo.biomed_client_signature', N'@n INT OUTPUT', @n = @n OUTPUT;
SELECT DB_NAME() AS db, 'before' AS moment, @n AS signatures;
IF @n > 0 AND ISNULL(CAST(SESSION_CONTEXT(N'biomed_client_signature_rollback_accepts_loss') AS INT), 0) <> 1
  THROW 51994, N'There are customer signatures: set biomed_client_signature_rollback_accepts_loss to confirm.', 1;

BEGIN TRY
  BEGIN TRANSACTION;
  IF OBJECT_ID(N'dbo.biomed_client_signature_insert_only', N'TR') IS NOT NULL DROP TRIGGER [dbo].[biomed_client_signature_insert_only];
  IF OBJECT_ID(N'dbo.biomed_client_signature_item', N'U') IS NOT NULL DROP TABLE [dbo].[biomed_client_signature_item];
  IF OBJECT_ID(N'dbo.biomed_client_signature', N'U') IS NOT NULL DROP TABLE [dbo].[biomed_client_signature];
  COMMIT TRANSACTION;
END TRY
BEGIN CATCH
  IF @@TRANCOUNT > 0 ROLLBACK TRANSACTION;
  THROW;
END CATCH;
SELECT DB_NAME() AS db, 'after' AS moment, OBJECT_ID(N'dbo.biomed_client_signature', N'U') AS signature_table;
