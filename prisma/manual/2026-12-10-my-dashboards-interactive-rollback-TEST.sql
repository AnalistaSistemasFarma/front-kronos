/*
  ROLLBACK (TEST ONLY) of 2026-12-10-my-dashboards-interactive-TEST.sql — DATABASE: KRONOSDB_PRUEBAS.
  "Mis tableros" interactive (filters, cross-filter, drill-down, pivot, Excel export). 2026-12-10.
  Authorized by Nicolás Rivera, SynerLink conversation 6, messages 1721–1723.

  Restores: pilot catalog columns (group,net_sales,documents / list columns), OLP max_rows 50, the event CHECK without 'export'
  (export audit rows are re-labelled 'query' with detail prefix 'export:'), and the previous version of the sample page.
  SQL RULE 2026-11-25: one batch, XACT_ABORT, LOCK_TIMEOUT 5000, validation, COMMIT or ROLLBACK + THROW.
*/
SET NOCOUNT ON;
SET XACT_ABORT ON;
SET LOCK_TIMEOUT 5000;

IF DB_NAME() NOT IN (N'KRONOSDB_PRUEBAS', N'kronos_ci')
  THROW 53141, N'Unexpected database: this script is only for KRONOSDB_PRUEBAS.', 1;

DECLARE @hash CHAR(64) = '952e9df7245dc27a459cc5882598317fae8371715bb658996dd62362f768ee4e';
BEGIN TRANSACTION;

UPDATE dbo.data_source_query_log SET event = N'query', detail = LEFT(CONCAT(N'export: ', detail), 400) WHERE event = N'export';
IF EXISTS (SELECT 1 FROM sys.check_constraints WHERE name = N'data_source_query_log_event_ck' AND definition LIKE N'%export%')
BEGIN
  ALTER TABLE dbo.data_source_query_log DROP CONSTRAINT data_source_query_log_event_ck;
  ALTER TABLE dbo.data_source_query_log WITH CHECK ADD CONSTRAINT data_source_query_log_event_ck
    CHECK (event IN (N'page_view', N'query', N'denied', N'error', N'save', N'share', N'rate_limited'));
END;
UPDATE dbo.data_source SET allowed_columns = N'group,net_sales,documents', max_rows = 50, updated_at = SYSUTCDATETIME() WHERE source_key = N'olp_sales_summary';
UPDATE dbo.data_source SET allowed_columns = N'id,subject,process,responsible,company,status,created_at,age_days,group,month,count', updated_at = SYSUTCDATETIME() WHERE source_key = N'my_requests';

DECLARE @page INT, @v INT;
SELECT TOP 1 @page = p.id_page, @v = v.id_version FROM dbo.generated_page p JOIN dbo.generated_page_version v ON v.id_version = p.current_version_id WHERE v.spec_hash = @hash;
IF @page IS NOT NULL
BEGIN
  DECLARE @prev INT = (SELECT TOP 1 id_version FROM dbo.generated_page_version WHERE id_page = @page AND id_version <> @v ORDER BY version DESC);
  UPDATE dbo.generated_page SET current_version_id = @prev, updated_at = SYSUTCDATETIME() WHERE id_page = @page;
  DELETE FROM dbo.generated_page_data_source WHERE id_version = @v;
  DELETE FROM dbo.generated_page_version WHERE id_version = @v;
END;

DECLARE @ck INT = (SELECT COUNT(*) FROM sys.check_constraints WHERE name = N'data_source_query_log_event_ck' AND definition NOT LIKE N'%export%');
DECLARE @left INT = (SELECT COUNT(*) FROM dbo.generated_page_version WHERE spec_hash = @hash);
IF @ck <> 1 OR @left <> 0
BEGIN
  ROLLBACK TRANSACTION;
  THROW 53142, N'Rollback validation failed: nothing was changed.', 1;
END;
COMMIT TRANSACTION;
SELECT @ck AS check_restored, @left AS sample_versions_left, @@TRANCOUNT AS open_transactions;
