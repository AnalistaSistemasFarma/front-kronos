/*
  ROLLBACK 2026-12-14-data-catalog-nexo-views (TEST or PROD): the CHECK back without 'nexo_view'.
  Stops if a catalog source still uses nexo_view (deactivate and change it first).
*/
SET NOCOUNT ON; SET XACT_ABORT ON; SET LOCK_TIMEOUT 5000;
IF DB_NAME() NOT IN (N'KRONOSDB_PRUEBAS', N'KRONOSDB') THROW 53363, N'Unexpected database.', 1;
IF EXISTS (SELECT 1 FROM dbo.data_catalog_source WHERE origin_type = N'nexo_view') THROW 53364, N'A catalog source still uses nexo_view.', 1;
BEGIN TRANSACTION;
ALTER TABLE dbo.data_catalog_source DROP CONSTRAINT data_catalog_source_origin_type_ck;
ALTER TABLE dbo.data_catalog_source ADD CONSTRAINT data_catalog_source_origin_type_ck CHECK (origin_type IN (N'sql_view', N'sap_documents', N'sap_view'));
COMMIT TRANSACTION;
SELECT definition FROM sys.check_constraints WHERE name = N'data_catalog_source_origin_type_ck';
