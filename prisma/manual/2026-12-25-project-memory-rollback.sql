-- ROLLBACK of 2026-12-25-project-memory. It deletes what the projects remember: export the table before.
-- Deploy the code without the feature first. Works on KRONOSDB_PRUEBAS and KRONOSDB.
SET NOCOUNT ON;
SET XACT_ABORT ON;
SET LOCK_TIMEOUT 5000;
BEGIN TRY
  IF DB_NAME() NOT IN (N'KRONOSDB_PRUEBAS', N'KRONOSDB') THROW 51000, N'Wrong database', 1;
  BEGIN TRANSACTION;
  DROP TABLE IF EXISTS dbo.chat_project_memory_log;
  DROP TABLE IF EXISTS dbo.chat_project_memory;
  COMMIT TRANSACTION;
END TRY
BEGIN CATCH
  IF XACT_STATE() <> 0 ROLLBACK TRANSACTION;
  THROW;
END CATCH;
