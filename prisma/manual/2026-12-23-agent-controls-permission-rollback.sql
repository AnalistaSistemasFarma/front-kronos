-- ROLLBACK of 2026-12-23-agent-controls-permission (TEST or PROD). Nobody can only look any more.

SET NOCOUNT ON;
SET XACT_ABORT ON;
SET LOCK_TIMEOUT 5000;
BEGIN TRY
  IF DB_NAME() NOT IN (N'KRONOSDB', N'KRONOSDB_PRUEBAS') THROW 51000, N'Wrong database', 1;
  BEGIN TRANSACTION;
  DELETE x FROM dbo.subprocess_user_company x JOIN dbo.subprocess s ON s.id_subprocess = x.id_subprocess WHERE s.subprocess_url = N'/process/chat/controls';
  DELETE FROM dbo.subprocess WHERE subprocess_url = N'/process/chat/controls';
  IF EXISTS (SELECT 1 FROM dbo.subprocess WHERE subprocess_url = N'/process/chat/controls') THROW 51001, N'The permission is still there', 1;
  COMMIT TRANSACTION;
END TRY
BEGIN CATCH
  IF XACT_STATE() <> 0 ROLLBACK TRANSACTION;
  THROW;
END CATCH;
