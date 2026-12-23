-- ROLLBACK of 2026-12-23-process-temporary-block (TEST or PROD).
-- The code works without this table (nothing is blocked), so it can run before or after reverting the code.
-- Every block, in force or past, is lost; the lines in process_category_change_log stay.

SET NOCOUNT ON;
SET XACT_ABORT ON;
SET LOCK_TIMEOUT 5000;
BEGIN TRY
  IF DB_NAME() NOT IN (N'KRONOSDB', N'KRONOSDB_PRUEBAS') THROW 51000, N'Wrong database', 1;
  BEGIN TRANSACTION;
  DROP TABLE IF EXISTS dbo.process_block;
  IF OBJECT_ID(N'dbo.process_block', N'U') IS NOT NULL THROW 51001, N'process_block is still there', 1;
  COMMIT TRANSACTION;
END TRY
BEGIN CATCH
  IF XACT_STATE() <> 0 ROLLBACK TRANSACTION;
  THROW;
END CATCH;

SELECT DB_NAME() AS db, OBJECT_ID(N'dbo.process_block') AS process_block;
