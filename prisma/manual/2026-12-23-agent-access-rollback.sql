-- ROLLBACK of 2026-12-23-agent-access (TEST or PROD). It also covers agent-access-import. All rules and their history are lost.
-- An agent that obeys these rules must be released from them first: it stops when it cannot read them.

SET NOCOUNT ON;
SET XACT_ABORT ON;
SET LOCK_TIMEOUT 5000;
BEGIN TRY
  IF DB_NAME() NOT IN (N'KRONOSDB', N'KRONOSDB_PRUEBAS') THROW 51000, N'Wrong database', 1;
  BEGIN TRANSACTION;
  DROP TABLE IF EXISTS dbo.agent_access_proposal;
  DROP TABLE IF EXISTS dbo.agent_access_rule;
  DROP TABLE IF EXISTS dbo.agent_access_profile;
  DROP TABLE IF EXISTS dbo.agent_access_log;
  IF OBJECT_ID(N'dbo.agent_access_proposal', N'U') IS NOT NULL OR OBJECT_ID(N'dbo.agent_access_rule', N'U') IS NOT NULL OR OBJECT_ID(N'dbo.agent_access_profile', N'U') IS NOT NULL OR OBJECT_ID(N'dbo.agent_access_log', N'U') IS NOT NULL
    THROW 51001, N'A table is still there', 1;
  COMMIT TRANSACTION;
END TRY
BEGIN CATCH
  IF XACT_STATE() <> 0 ROLLBACK TRANSACTION;
  THROW;
END CATCH;

SELECT DB_NAME() AS db, OBJECT_ID(N'dbo.agent_access_log') AS agent_access_log;
