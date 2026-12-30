-- ROLLBACK of 2026-12-30-agent-report-notices. TEST only (KRONOSDB_PRUEBAS).
-- Turn AGENT_TALKS off or go back to the previous code, and restart, first. The notices already in the chats keep their reference and show no text.
SET NOCOUNT ON;
SET XACT_ABORT ON;
SET LOCK_TIMEOUT 5000;
BEGIN TRY
  IF DB_NAME() <> N'KRONOSDB_PRUEBAS' THROW 51000, N'Wrong database: run this script on KRONOSDB_PRUEBAS', 1;
  BEGIN TRANSACTION;
  DROP TABLE IF EXISTS dbo.agent_talk_report_notice;
  DROP TABLE IF EXISTS dbo.agent_talk_answer_notice;
  IF EXISTS (SELECT 1 FROM sys.tables WHERE name IN (N'agent_talk_report_notice', N'agent_talk_answer_notice')) THROW 51003, N'A notice table is still there', 1;
  COMMIT TRANSACTION;
END TRY
BEGIN CATCH
  IF XACT_STATE() <> 0 ROLLBACK TRANSACTION;
  THROW;
END CATCH;

SELECT DB_NAME() AS db, COUNT(*) AS notice_tables FROM sys.tables WHERE name IN (N'agent_talk_report_notice', N'agent_talk_answer_notice');
