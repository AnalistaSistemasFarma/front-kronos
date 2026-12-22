/*
  ROLLBACK of 2026-12-22-data-catalog-purchase-cycle (TEST or PRODUCTION). Refuses to run while a
  saved page uses the source. SQL RULE 2026-11-25: one batch, validation -> COMMIT or ROLLBACK + THROW.
*/
SET NOCOUNT ON; SET XACT_ABORT ON; SET LOCK_TIMEOUT 5000;
IF DB_NAME() NOT IN (N'KRONOSDB_PRUEBAS', N'KRONOSDB', N'kronos_ci') THROW 53405, N'Unexpected database.', 1;
IF EXISTS (SELECT 1 FROM dbo.generated_page_data_source WHERE source_key = N'purchase_cycle')
  THROW 53406, N'A saved page uses this source: change the page first.', 1;
DECLARE @src INT = (SELECT id_data_source FROM dbo.data_source WHERE source_key = N'purchase_cycle');
BEGIN TRANSACTION;
IF OBJECT_ID(N'dbo.scheduled_job_run', N'U') IS NOT NULL
  DELETE r FROM dbo.scheduled_job_run r JOIN dbo.scheduled_job j ON j.id = r.id_job WHERE j.job_type = N'purchase_cycle_refresh';
DELETE FROM dbo.scheduled_job WHERE job_type = N'purchase_cycle_refresh';
DELETE FROM dbo.data_source_access WHERE id_data_source = @src;
DELETE FROM dbo.data_catalog_row_rule WHERE id_data_source = @src;
DELETE FROM dbo.data_catalog_field WHERE id_data_source = @src;
DELETE FROM dbo.data_catalog_source WHERE id_data_source = @src;
DELETE FROM dbo.data_source WHERE id_data_source = @src;
IF EXISTS (SELECT 1 FROM dbo.data_source WHERE source_key = N'purchase_cycle')
BEGIN ROLLBACK TRANSACTION; THROW 53407, N'Validation failed. Nothing was changed.', 1; END;
COMMIT TRANSACTION;
SELECT N'purchase_cycle removed' AS result;
