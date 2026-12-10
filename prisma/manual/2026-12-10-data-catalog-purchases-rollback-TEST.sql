/*
  ROLLBACK (TEST) of 2026-12-10-data-catalog-purchases-TEST.sql. DATABASE: KRONOSDB_PRUEBAS.
  Removes purchases_summary (catalog config, fields, rule, access) if no saved page still uses it.
  The origin_type CHECK keeps accepting 'sap_documents' (harmless).
  SQL RULE 2026-11-25: one batch, XACT_ABORT, LOCK_TIMEOUT 5000, validation -> COMMIT or ROLLBACK+THROW.
*/
SET NOCOUNT ON; SET XACT_ABORT ON; SET LOCK_TIMEOUT 5000;
IF DB_NAME() NOT IN (N'KRONOSDB_PRUEBAS', N'kronos_ci') THROW 53261, N'Unexpected database.', 1;
IF EXISTS (SELECT 1 FROM dbo.generated_page_data_source pds JOIN dbo.generated_page_version v ON v.id_version = pds.id_version
            JOIN dbo.generated_page p ON p.current_version_id = v.id_version WHERE pds.source_key = N'purchases_summary' AND p.status = N'active')
  THROW 53262, N'An active dashboard uses purchases_summary: archive it first.', 1;
DECLARE @src INT = (SELECT id_data_source FROM dbo.data_source WHERE source_key = N'purchases_summary');
BEGIN TRANSACTION;
DELETE FROM dbo.data_catalog_source WHERE id_data_source = @src;
DELETE FROM dbo.data_source_access WHERE id_data_source = @src;
DELETE FROM dbo.data_source WHERE id_data_source = @src;
INSERT INTO dbo.data_catalog_change_log (id_data_source, source_key, entity, action, changed_by, detail)
VALUES (NULL, N'purchases_summary', N'source', N'delete', N'rollback-script', N'{"script":"2026-12-10-data-catalog-purchases-rollback-TEST.sql"}');
IF EXISTS (SELECT 1 FROM dbo.data_source WHERE source_key = N'purchases_summary')
BEGIN ROLLBACK TRANSACTION; THROW 53263, N'Validation failed.', 1; END;
COMMIT TRANSACTION;
SELECT N'purchases_summary removed' AS result;
