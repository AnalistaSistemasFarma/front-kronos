/*
  ROLLBACK of 2026-12-10-data-catalog-TEST.sql / -PROD.sql (only AFTER the code is rolled back).
  Drops the four data_catalog_* tables, the column data_source_access.can_view_sensitive and the
  view dbo.vw_dashboard_my_requests. Catalog-only data_source rows (row_filter = 'catalog') that no
  saved page uses are deleted too; if a page uses one, the script stops.
  SQL RULE 2026-11-25: one batch, XACT_ABORT, LOCK_TIMEOUT 5000, validation -> COMMIT or ROLLBACK+THROW.
*/
SET NOCOUNT ON;
SET XACT_ABORT ON;
SET LOCK_TIMEOUT 5000;
IF DB_NAME() NOT IN (N'KRONOSDB_PRUEBAS', N'KRONOSDB', N'kronos_ci') THROW 53231, N'Unexpected database.', 1;
IF EXISTS (SELECT 1 FROM dbo.generated_page_data_source pds INNER JOIN dbo.data_source ds ON ds.source_key = pds.source_key WHERE ds.row_filter = N'catalog')
  THROW 53232, N'A saved dashboard uses a catalog-only source: archive it first.', 1;

BEGIN TRANSACTION;
DELETE a FROM dbo.data_source_access a INNER JOIN dbo.data_source ds ON ds.id_data_source = a.id_data_source WHERE ds.row_filter = N'catalog';
IF OBJECT_ID(N'dbo.data_catalog_row_rule', N'U') IS NOT NULL DROP TABLE dbo.data_catalog_row_rule;
IF OBJECT_ID(N'dbo.data_catalog_field', N'U') IS NOT NULL DROP TABLE dbo.data_catalog_field;
IF OBJECT_ID(N'dbo.data_catalog_change_log', N'U') IS NOT NULL DROP TABLE dbo.data_catalog_change_log;
IF OBJECT_ID(N'dbo.data_catalog_source', N'U') IS NOT NULL DROP TABLE dbo.data_catalog_source;
DELETE FROM dbo.data_source WHERE row_filter = N'catalog';
IF COL_LENGTH(N'dbo.data_source_access', N'can_view_sensitive') IS NOT NULL
BEGIN
  ALTER TABLE dbo.data_source_access DROP CONSTRAINT data_source_access_sensitive_df;
  ALTER TABLE dbo.data_source_access DROP COLUMN can_view_sensitive;
END;
IF OBJECT_ID(N'dbo.vw_dashboard_my_requests', N'V') IS NOT NULL DROP VIEW dbo.vw_dashboard_my_requests;

IF OBJECT_ID(N'dbo.data_catalog_source', N'U') IS NOT NULL OR COL_LENGTH(N'dbo.data_source_access', N'can_view_sensitive') IS NOT NULL
   OR OBJECT_ID(N'dbo.vw_dashboard_my_requests', N'V') IS NOT NULL
BEGIN
  ROLLBACK TRANSACTION;
  THROW 53233, N'Validation failed: rollback incomplete. Nothing was changed.', 1;
END;
COMMIT TRANSACTION;
SELECT N'data catalog removed' AS result;
