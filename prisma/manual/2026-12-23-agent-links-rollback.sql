-- ROLLBACK of 2026-12-23-agent-links (TEST or PROD). The agents stop asking each other. Run it before the rollback of agent-controls.

SET NOCOUNT ON;
SET XACT_ABORT ON;
SET LOCK_TIMEOUT 5000;
BEGIN TRY
  IF DB_NAME() NOT IN (N'KRONOSDB', N'KRONOSDB_PRUEBAS') THROW 51000, N'Wrong database', 1;
  BEGIN TRANSACTION;
  DROP TABLE IF EXISTS dbo.agent_link_call;
  DROP TABLE IF EXISTS dbo.agent_link;
  IF OBJECT_ID(N'dbo.agent_link_call', N'U') IS NOT NULL OR OBJECT_ID(N'dbo.agent_link', N'U') IS NOT NULL
    THROW 51001, N'A table is still there', 1;
  COMMIT TRANSACTION;
END TRY
BEGIN CATCH
  IF XACT_STATE() <> 0 ROLLBACK TRANSACTION;
  THROW;
END CATCH;

SELECT DB_NAME() AS db, OBJECT_ID(N'dbo.agent_link') AS agent_link;
