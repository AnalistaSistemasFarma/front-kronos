-- ROLLBACK of 2026-12-23-agent-memory (TEST or PROD). Every agent goes back to isolated within seconds. The notes are not here.

SET NOCOUNT ON;
SET XACT_ABORT ON;
SET LOCK_TIMEOUT 5000;
BEGIN TRY
  IF DB_NAME() NOT IN (N'KRONOSDB', N'KRONOSDB_PRUEBAS') THROW 51000, N'Wrong database', 1;
  BEGIN TRANSACTION;
  DROP TABLE IF EXISTS dbo.agent_memory_read;
  DROP TABLE IF EXISTS dbo.agent_memory_loan;
  DROP TABLE IF EXISTS dbo.agent_memory_member;
  DROP TABLE IF EXISTS dbo.agent_memory_space;
  IF OBJECT_ID(N'dbo.agent_memory_space', N'U') IS NOT NULL THROW 51001, N'agent_memory_space is still there', 1;
  COMMIT TRANSACTION;
END TRY
BEGIN CATCH
  IF XACT_STATE() <> 0 ROLLBACK TRANSACTION;
  THROW;
END CATCH;

SELECT DB_NAME() AS db, OBJECT_ID(N'dbo.agent_memory_space') AS agent_memory_space;
