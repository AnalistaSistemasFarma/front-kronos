-- WARNING: this DELETES all the rules, the settings and their history. They cannot be recovered. EXPORT them before you run it.
-- ROLLBACK of 2026-12-23-agent-controls (TEST or PROD).
-- The code works without these tables: the page says that they are not installed. An agent that reads its controls
-- keeps the last valid ones without write access for 24 hours and then stops. All rules and their history are lost.

SET NOCOUNT ON;
SET XACT_ABORT ON;
SET LOCK_TIMEOUT 5000;
BEGIN TRY
  IF DB_NAME() NOT IN (N'KRONOSDB', N'KRONOSDB_PRUEBAS') THROW 51000, N'Wrong database', 1;
  BEGIN TRANSACTION;
  DROP TABLE IF EXISTS dbo.agent_control_block;
  DROP TABLE IF EXISTS dbo.agent_control_log;
  DROP TABLE IF EXISTS dbo.agent_control_rule;
  DROP TABLE IF EXISTS dbo.agent_control;
  IF OBJECT_ID(N'dbo.agent_control', N'U') IS NOT NULL THROW 51001, N'agent_control is still there', 1;
  COMMIT TRANSACTION;
END TRY
BEGIN CATCH
  IF XACT_STATE() <> 0 ROLLBACK TRANSACTION;
  THROW;
END CATCH;

SELECT DB_NAME() AS db, OBJECT_ID(N'dbo.agent_control') AS agent_control;
