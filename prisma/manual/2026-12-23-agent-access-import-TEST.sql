-- TEST (KRONOSDB_PRUEBAS). Same script for TEST and PROD.
-- How complete the photo of today's access of each agent is, and an owner taken from existing records for a person to confirm.
-- An agent without these data shows "incomplete information". Additive and idempotent: four nullable columns.
-- Needs 2026-12-23-agent-access first. ORDER: before the code.
-- ROLLBACK: ALTER TABLE dbo.agent_access_profile DROP COLUMN imported_at, import_missing, proposed_owner, proposed_owner_source;

SET NOCOUNT ON;
SET XACT_ABORT ON;
SET LOCK_TIMEOUT 5000;
BEGIN TRY
  IF DB_NAME() <> N'KRONOSDB_PRUEBAS' THROW 51000, N'Wrong database: run this script on KRONOSDB_PRUEBAS', 1;
  IF OBJECT_ID(N'dbo.agent_access_profile', N'U') IS NULL THROW 51001, N'agent_access_profile is missing', 1;
  BEGIN TRANSACTION;
  IF COL_LENGTH(N'dbo.agent_access_profile', N'imported_at') IS NULL
    ALTER TABLE dbo.agent_access_profile ADD imported_at DATETIME2(3) NULL, import_missing NVARCHAR(3000) NULL, proposed_owner NVARCHAR(255) NULL, proposed_owner_source NVARCHAR(200) NULL;
  IF (SELECT COUNT(*) FROM sys.columns WHERE object_id = OBJECT_ID(N'dbo.agent_access_profile')) <> 13
    THROW 51002, N'agent_access_profile does not have the expected shape', 1;
  COMMIT TRANSACTION;
END TRY
BEGIN CATCH
  IF XACT_STATE() <> 0 ROLLBACK TRANSACTION;
  THROW;
END CATCH;

SELECT DB_NAME() AS db, COL_LENGTH(N'dbo.agent_access_profile', N'import_missing') AS import_missing;
