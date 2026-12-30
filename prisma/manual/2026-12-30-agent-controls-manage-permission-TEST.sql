-- TEST (KRONOSDB_PRUEBAS). Same script for TEST and PROD.
-- Assignable permission to change the agent controls. The server also asks for the administrator role: neither of them is enough alone.
-- Additive and idempotent: one row in subprocess. Nobody receives it here, so nobody can change the controls until it is given.
-- ORDER: after 2026-12-23-agent-controls-permission. ROLLBACK: 2026-12-30-agent-controls-manage-permission-rollback.sql

SET NOCOUNT ON;
SET XACT_ABORT ON;
SET LOCK_TIMEOUT 5000;
BEGIN TRY
  IF DB_NAME() <> N'KRONOSDB_PRUEBAS' THROW 51000, N'Wrong database: run this script on KRONOSDB_PRUEBAS', 1;
  DECLARE @process INT = (SELECT id_process FROM dbo.subprocess WHERE subprocess_url = N'/process/chat/controls');
  IF @process IS NULL THROW 51001, N'Run 2026-12-23-agent-controls-permission first', 1;
  BEGIN TRANSACTION;
  INSERT INTO dbo.subprocess (subprocess, id_process, subprocess_url)
    SELECT N'Controles del agente (cambiar)', @process, N'/process/chat/controls/all'
    WHERE NOT EXISTS (SELECT 1 FROM dbo.subprocess WITH (UPDLOCK, HOLDLOCK) WHERE subprocess_url = N'/process/chat/controls/all');
  IF (SELECT COUNT(*) FROM dbo.subprocess WHERE subprocess_url = N'/process/chat/controls/all') <> 1 THROW 51002, N'Expected exactly one permission', 1;
  COMMIT TRANSACTION;
END TRY
BEGIN CATCH
  IF XACT_STATE() <> 0 ROLLBACK TRANSACTION;
  THROW;
END CATCH;

SELECT DB_NAME() AS db, id_subprocess, subprocess, id_process FROM dbo.subprocess WHERE subprocess_url IN (N'/process/chat/controls', N'/process/chat/controls/all');
