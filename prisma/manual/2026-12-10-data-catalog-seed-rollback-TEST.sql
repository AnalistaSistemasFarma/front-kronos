/*
  ROLLBACK (TEST) of 2026-12-10-data-catalog-seed-TEST.sql. DATABASE: KRONOSDB_PRUEBAS.
  Removes the catalog configuration of my_requests (the code source keeps serving it), the source
  requests_history (only if no saved page uses it), and the admin subprocess with its grants.
  SQL RULE 2026-11-25: one batch, XACT_ABORT, LOCK_TIMEOUT 5000, validation -> COMMIT or ROLLBACK+THROW.
*/
SET NOCOUNT ON;
SET XACT_ABORT ON;
SET LOCK_TIMEOUT 5000;
IF DB_NAME() NOT IN (N'KRONOSDB_PRUEBAS', N'kronos_ci') THROW 53221, N'Unexpected database.', 1;

DECLARE @srcRequests INT = (SELECT id_data_source FROM dbo.data_source WHERE source_key = N'my_requests');
DECLARE @srcHistory INT = (SELECT id_data_source FROM dbo.data_source WHERE source_key = N'requests_history');
DECLARE @sub INT = (SELECT TOP 1 id_subprocess FROM dbo.subprocess WHERE subprocess_url = N'/process/data-catalog');
IF @srcHistory IS NOT NULL AND EXISTS (SELECT 1 FROM dbo.generated_page_data_source WHERE source_key = N'requests_history')
  THROW 53222, N'A saved dashboard uses requests_history: archive it first.', 1;

BEGIN TRANSACTION;
DELETE FROM dbo.data_catalog_source WHERE id_data_source IN (@srcRequests, @srcHistory); -- fields and rules cascade
DELETE FROM dbo.data_source_access WHERE id_data_source = @srcHistory;
DELETE FROM dbo.data_source WHERE id_data_source = @srcHistory;
DELETE FROM dbo.subprocess_user_company WHERE id_subprocess = @sub;
DELETE FROM dbo.subprocess WHERE id_subprocess = @sub;
INSERT INTO dbo.data_catalog_change_log (id_data_source, source_key, entity, action, changed_by, detail)
VALUES (NULL, N'my_requests', N'source', N'delete', N'rollback-script', N'{"script":"2026-12-10-data-catalog-seed-rollback-TEST.sql"}');

IF EXISTS (SELECT 1 FROM dbo.data_catalog_source WHERE id_data_source IN (@srcRequests, @srcHistory))
   OR EXISTS (SELECT 1 FROM dbo.data_source WHERE source_key = N'requests_history')
   OR EXISTS (SELECT 1 FROM dbo.subprocess WHERE subprocess_url = N'/process/data-catalog')
BEGIN
  ROLLBACK TRANSACTION;
  THROW 53223, N'Validation failed: rollback incomplete. Nothing was changed.', 1;
END;
COMMIT TRANSACTION;
SELECT N'data catalog seed removed' AS result;
