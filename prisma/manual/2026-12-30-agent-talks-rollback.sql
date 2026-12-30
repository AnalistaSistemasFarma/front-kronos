-- ROLLBACK of 2026-12-30-agent-talks. TEST only (KRONOSDB_PRUEBAS).
-- Turn AGENT_TALKS off and restart first. It deletes the permissions, the questions, the reports and their audit: export them before if they matter.
SET NOCOUNT ON;
SET XACT_ABORT ON;
SET LOCK_TIMEOUT 5000;
BEGIN TRY
  IF DB_NAME() <> N'KRONOSDB_PRUEBAS' THROW 51000, N'Wrong database: run this script on KRONOSDB_PRUEBAS', 1;
  BEGIN TRANSACTION;

  DROP TABLE IF EXISTS dbo.agent_talk_presence;
  DROP TABLE IF EXISTS dbo.agent_talk_report_reading;
  DROP TABLE IF EXISTS dbo.agent_talk_report;
  DROP TABLE IF EXISTS dbo.agent_talk_text_access;
  DROP TABLE IF EXISTS dbo.agent_talk_request;
  DROP TABLE IF EXISTS dbo.agent_talk_card;
  DROP TABLE IF EXISTS dbo.agent_talk_log;
  DROP TABLE IF EXISTS dbo.agent_talk_permission;

  IF EXISTS (SELECT 1 FROM sys.tables WHERE name LIKE 'agent[_]talk[_]%') THROW 51003, N'An agent talk table is still there', 1;
  COMMIT TRANSACTION;
END TRY
BEGIN CATCH
  IF XACT_STATE() <> 0 ROLLBACK TRANSACTION;
  THROW;
END CATCH;

SELECT DB_NAME() AS db, COUNT(*) AS agent_talk_tables FROM sys.tables WHERE name LIKE 'agent[_]talk[_]%';
