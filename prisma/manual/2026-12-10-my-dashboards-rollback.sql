/*
  ROLLBACK — "Mis tableros" pilot (2026-12-10). Drops the seven tables of 2026-12-10-my-dashboards-*.sql.
  Run ONLY after the code that uses them is rolled back. It deletes the saved dashboards and the audit log:
  take a COPY_ONLY backup first. The seed rows outside these tables (subprocess "Mis tableros", its grants,
  the "Solicitud para compartir tablero" process and the api_permission codes) are removed by
  2026-12-10-my-dashboards-seed-rollback-TEST.sql (TEST only).
  SQL RULE 2026-11-25: one batch, XACT_ABORT, LOCK_TIMEOUT 5000, validation, COMMIT or ROLLBACK + THROW.
*/
SET NOCOUNT ON;
SET XACT_ABORT ON;
SET LOCK_TIMEOUT 5000;

IF DB_NAME() NOT IN (N'KRONOSDB_PRUEBAS', N'KRONOSDB', N'kronos_ci')
  THROW 53111, N'Unexpected database.', 1;

BEGIN TRANSACTION;

IF OBJECT_ID(N'dbo.generated_page_data_source', N'U') IS NOT NULL DROP TABLE dbo.generated_page_data_source;
IF OBJECT_ID(N'dbo.generated_page_access', N'U') IS NOT NULL DROP TABLE dbo.generated_page_access;
IF OBJECT_ID(N'dbo.generated_page_version', N'U') IS NOT NULL DROP TABLE dbo.generated_page_version;
IF OBJECT_ID(N'dbo.generated_page', N'U') IS NOT NULL DROP TABLE dbo.generated_page;
IF OBJECT_ID(N'dbo.data_source_access', N'U') IS NOT NULL DROP TABLE dbo.data_source_access;
IF OBJECT_ID(N'dbo.data_source', N'U') IS NOT NULL DROP TABLE dbo.data_source;
IF OBJECT_ID(N'dbo.data_source_query_log', N'U') IS NOT NULL DROP TABLE dbo.data_source_query_log;

DECLARE @left INT = (SELECT COUNT(*) FROM sys.tables WHERE schema_id = SCHEMA_ID(N'dbo') AND name IN (
  N'data_source', N'data_source_access', N'generated_page', N'generated_page_version',
  N'generated_page_data_source', N'generated_page_access', N'data_source_query_log'));
IF @left <> 0
BEGIN
  ROLLBACK TRANSACTION;
  THROW 53112, N'Validation failed: some "Mis tableros" tables are still there.', 1;
END

COMMIT TRANSACTION;
SELECT DB_NAME() AS [database], @left AS my_dashboards_tables_left, @@TRANCOUNT AS open_transactions;
