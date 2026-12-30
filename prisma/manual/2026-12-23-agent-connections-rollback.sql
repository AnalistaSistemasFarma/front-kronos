-- ROLLBACK of 2026-12-23-agent-connections (TEST or PROD). Only the snapshot of the screen is lost.

SET NOCOUNT ON;
SET XACT_ABORT ON;
SET LOCK_TIMEOUT 5000;
BEGIN TRY
  IF DB_NAME() NOT IN (N'KRONOSDB', N'KRONOSDB_PRUEBAS') THROW 51000, N'Wrong database', 1;
  BEGIN TRANSACTION;
  DROP TABLE IF EXISTS dbo.agent_connection_snapshot;
  IF OBJECT_ID(N'dbo.agent_connection_snapshot', N'U') IS NOT NULL
    THROW 51001, N'A table is still there', 1;
  COMMIT TRANSACTION;
END TRY
BEGIN CATCH
  IF XACT_STATE() <> 0 ROLLBACK TRANSACTION;
  THROW;
END CATCH;

SELECT DB_NAME() AS db, OBJECT_ID(N'dbo.agent_connection_snapshot') AS agent_connection_snapshot;
