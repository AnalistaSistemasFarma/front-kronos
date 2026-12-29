/*
  ROLLBACK (PRODUCTION or TESTING) of 2026-12-23-data-catalog-assigned-tasks-*.sql.
  Refuses to run while a current version of an active page uses the source.
*/
SET NOCOUNT ON; SET XACT_ABORT ON; SET LOCK_TIMEOUT 5000;
IF DB_NAME() NOT IN (N'KRONOSDB', N'KRONOSDB_PRUEBAS') THROW 53611, N'Unexpected database.', 1;
DECLARE @owner NVARCHAR(255) = (SELECT TOP 1 c.updated_by FROM dbo.data_catalog_source c INNER JOIN dbo.data_source s ON s.id_data_source = c.id_data_source
                                 INNER JOIN dbo.[user] u ON u.id = c.updated_by WHERE s.source_key = N'general_requests');
DECLARE @src INT = (SELECT id_data_source FROM dbo.data_source WHERE source_key = N'assigned_tasks');
IF @owner IS NULL OR @src IS NULL THROW 53612, N'Owner or source not found: nothing to roll back.', 1;
IF EXISTS (SELECT 1 FROM dbo.generated_page_data_source s INNER JOIN dbo.generated_page p ON p.current_version_id = s.id_version
            WHERE s.source_key = N'assigned_tasks' AND p.status = N'active')
  THROW 53614, N'An active page uses this source: change the page first (or set data_source.active = 0).', 1;
BEGIN TRANSACTION;
DELETE FROM dbo.data_source_access WHERE id_data_source = @src;
DELETE FROM dbo.data_catalog_row_rule WHERE id_data_source = @src;
DELETE FROM dbo.data_catalog_field WHERE id_data_source = @src;
DELETE FROM dbo.data_catalog_source WHERE id_data_source = @src;
DELETE FROM dbo.data_source WHERE id_data_source = @src;
INSERT INTO dbo.data_catalog_change_log (id_data_source, source_key, entity, action, changed_by, detail)
VALUES (NULL, N'assigned_tasks', N'source', N'delete', @owner, N'{"script":"2026-12-23-data-catalog-assigned-tasks-rollback"}');
IF OBJECT_ID(N'dbo.vw_dashboard_assigned_tasks', N'V') IS NOT NULL DROP VIEW dbo.vw_dashboard_assigned_tasks;
IF EXISTS (SELECT 1 FROM dbo.data_source WHERE source_key = N'assigned_tasks') OR EXISTS (SELECT 1 FROM dbo.data_source_access WHERE id_data_source = @src)
   OR OBJECT_ID(N'dbo.vw_dashboard_assigned_tasks', N'V') IS NOT NULL
BEGIN ROLLBACK TRANSACTION; THROW 53613, N'Validation failed. Nothing was changed.', 1; END;
COMMIT TRANSACTION;
SELECT N'assigned_tasks removed' AS result, @@TRANCOUNT AS open_transactions;
