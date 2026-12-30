-- TEST (KRONOSDB_PRUEBAS). Same script for TEST and PROD.
-- Assignable permission of the page of agent controls. It only allows to look; changes need 2026-12-30-agent-controls-manage-permission (server check).
-- Additive and idempotent: one row in subprocess. Nobody receives it here.
-- ORDER: after 2026-12-23-agent-controls. ROLLBACK: 2026-12-23-agent-controls-permission-rollback.sql

SET NOCOUNT ON;
SET XACT_ABORT ON;
SET LOCK_TIMEOUT 5000;
BEGIN TRY
  IF DB_NAME() <> N'KRONOSDB_PRUEBAS' THROW 51000, N'Wrong database: run this script on KRONOSDB_PRUEBAS', 1;
  DECLARE @process INT = (SELECT TOP 1 id_process FROM dbo.subprocess WHERE subprocess_url = N'/process/chat' ORDER BY id_subprocess);
  IF @process IS NULL THROW 51001, N'The chat process is missing', 1;
  BEGIN TRANSACTION;
  INSERT INTO dbo.subprocess (subprocess, id_process, subprocess_url)
    SELECT N'Controles del agente (solo ver)', @process, N'/process/chat/controls'
    WHERE NOT EXISTS (SELECT 1 FROM dbo.subprocess WITH (UPDLOCK, HOLDLOCK) WHERE subprocess_url = N'/process/chat/controls');
  IF (SELECT COUNT(*) FROM dbo.subprocess WHERE subprocess_url = N'/process/chat/controls') <> 1 THROW 51002, N'Expected exactly one permission', 1;
  COMMIT TRANSACTION;
END TRY
BEGIN CATCH
  IF XACT_STATE() <> 0 ROLLBACK TRANSACTION;
  THROW;
END CATCH;

SELECT DB_NAME() AS db, id_subprocess, subprocess, id_process FROM dbo.subprocess WHERE subprocess_url = N'/process/chat/controls';
