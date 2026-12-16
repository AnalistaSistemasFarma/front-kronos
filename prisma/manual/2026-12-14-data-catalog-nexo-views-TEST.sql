/*
  KRONOSDB_PRUEBAS: data_catalog_source.origin_type also accepts 'nexo_view' (views PUBLISHED by Nexo GSS, read through
  Nexo GSS with the SynerLink token, scope views:read; Nexo GSS reads the SQL mirror when it is on). 2026-12-14.
  REQUIRES: 2026-12-10-data-catalog-sap-views (the CHECK already has sap_view) and Nexo GSS with views:read.
  SQL RULE 2026-11-25: one batch, XACT_ABORT, LOCK_TIMEOUT 5000, validation -> COMMIT or ROLLBACK+THROW.
  Rollback: 2026-12-14-data-catalog-nexo-views-rollback.sql (only when no source uses nexo_view).
*/
SET NOCOUNT ON; SET XACT_ABORT ON; SET LOCK_TIMEOUT 5000;
IF DB_NAME() <> N'KRONOSDB_PRUEBAS' THROW 53361, N'KRONOSDB_PRUEBAS only.', 1;
BEGIN TRANSACTION;
IF EXISTS (SELECT 1 FROM sys.check_constraints WHERE name = N'data_catalog_source_origin_type_ck' AND definition NOT LIKE N'%nexo_view''%')
BEGIN
  ALTER TABLE dbo.data_catalog_source DROP CONSTRAINT data_catalog_source_origin_type_ck;
  ALTER TABLE dbo.data_catalog_source ADD CONSTRAINT data_catalog_source_origin_type_ck CHECK (origin_type IN (N'sql_view', N'sap_documents', N'sap_view', N'nexo_view'));
END;
IF NOT EXISTS (SELECT 1 FROM sys.check_constraints WHERE name = N'data_catalog_source_origin_type_ck' AND definition LIKE N'%nexo_view''%')
BEGIN ROLLBACK TRANSACTION; THROW 53362, N'Validation failed: constraint not updated.', 1; END;
COMMIT TRANSACTION;
SELECT definition FROM sys.check_constraints WHERE name = N'data_catalog_source_origin_type_ck';
