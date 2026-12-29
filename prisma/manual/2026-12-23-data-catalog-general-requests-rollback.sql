/*
  ROLLBACK of 2026-12-23-data-catalog-general-requests-*.sql (KRONOSDB or KRONOSDB_PRUEBAS).
  Removes the source general_requests (fields, rules and access included) and its view. It keeps the
  change log and adds a delete row, so every process reloads the catalog. Request data is not touched.
  It refuses to run while a saved page uses the source.
*/
SET NOCOUNT ON; SET XACT_ABORT ON; SET LOCK_TIMEOUT 5000;
IF DB_NAME() NOT IN (N'KRONOSDB', N'KRONOSDB_PRUEBAS') THROW 53511, N'Unexpected database.', 1;
DECLARE @owner NVARCHAR(255) = (SELECT TOP 1 id FROM dbo.[user] WHERE LOWER(email) = N'nicolas.rivera@gsslatam.com');
DECLARE @src INT = (SELECT id_data_source FROM dbo.data_source WHERE source_key = N'general_requests');
IF EXISTS (SELECT 1 FROM dbo.generated_page_data_source WHERE source_key = N'general_requests')
  THROW 53514, N'A saved page uses this source: change the page first (or set data_source.active = 0).', 1;
IF @owner IS NULL OR @src IS NULL THROW 53512, N'Owner or source not found: nothing to roll back.', 1;
BEGIN TRANSACTION;
DELETE FROM dbo.data_source_access WHERE id_data_source = @src;
DELETE FROM dbo.data_catalog_row_rule WHERE id_data_source = @src;
DELETE FROM dbo.data_catalog_field WHERE id_data_source = @src;
DELETE FROM dbo.data_catalog_source WHERE id_data_source = @src;
DELETE FROM dbo.data_source WHERE id_data_source = @src;
INSERT INTO dbo.data_catalog_change_log (id_data_source, source_key, entity, action, changed_by, detail)
VALUES (NULL, N'general_requests', N'source', N'delete', @owner, N'{"script":"2026-12-23-data-catalog-general-requests-rollback"}');
IF OBJECT_ID(N'dbo.vw_dashboard_general_requests', N'V') IS NOT NULL DROP VIEW dbo.vw_dashboard_general_requests;
IF EXISTS (SELECT 1 FROM dbo.data_source WHERE source_key = N'general_requests') OR EXISTS (SELECT 1 FROM dbo.data_source_access WHERE id_data_source = @src)
   OR OBJECT_ID(N'dbo.vw_dashboard_general_requests', N'V') IS NOT NULL
BEGIN ROLLBACK TRANSACTION; THROW 53513, N'Validation failed. Nothing was changed.', 1; END;
COMMIT TRANSACTION;
SELECT N'general_requests removed' AS result;
