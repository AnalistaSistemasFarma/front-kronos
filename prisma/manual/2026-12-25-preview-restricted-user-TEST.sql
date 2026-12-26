/*
  Restricted database user of the UI preview (scripts/preview/README.md). TESTING database only.
  It has no login: only the preview SQL gateway uses it, with EXECUTE AS USER ... WITH NO REVERT.
  Reads and writes rows; cannot change the schema or reach another database.
  Reversal: 2026-12-25-preview-restricted-user-rollback.sql
*/
SET XACT_ABORT ON;
SET LOCK_TIMEOUT 5000;
IF DB_NAME() <> N'KRONOSDB_PRUEBAS' THROW 50000, 'Testing database only.', 1;

BEGIN TRY
  BEGIN TRAN;
  IF DATABASE_PRINCIPAL_ID(N'preview_app') IS NULL
    CREATE USER preview_app WITHOUT LOGIN WITH DEFAULT_SCHEMA = dbo;
  ALTER ROLE db_datareader ADD MEMBER preview_app;
  ALTER ROLE db_datawriter ADD MEMBER preview_app;
  GRANT EXECUTE TO preview_app;
  -- The preview must never repoint a company to another SAP database.
  DENY INSERT, UPDATE, DELETE ON dbo.sap_endpoints TO preview_app;

  IF (SELECT COUNT(*) FROM sys.database_role_members m JOIN sys.database_principals r ON r.principal_id = m.role_principal_id
      WHERE m.member_principal_id = DATABASE_PRINCIPAL_ID(N'preview_app') AND r.name IN (N'db_datareader', N'db_datawriter')) <> 2
     OR EXISTS (SELECT 1 FROM sys.database_role_members m JOIN sys.database_principals r ON r.principal_id = m.role_principal_id
      WHERE m.member_principal_id = DATABASE_PRINCIPAL_ID(N'preview_app') AND r.name NOT IN (N'db_datareader', N'db_datawriter'))
    THROW 50001, 'preview_app does not have exactly the expected roles.', 1;
  COMMIT;
END TRY
BEGIN CATCH
  IF @@TRANCOUNT > 0 ROLLBACK;
  THROW;
END CATCH;
