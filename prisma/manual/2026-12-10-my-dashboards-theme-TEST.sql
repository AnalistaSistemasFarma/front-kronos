/*
  "Mis tableros": company brand theme ("Línea gráfica") per page (2026-12-10, Nicolás Rivera, SynerLink conv 6 msg 1757).
  Adds generated_page.theme (NVARCHAR(20), NULL = GSS). The app and the kronos MCP validate the value against the
  owner's companies (lib/my-dashboards/themes.ts); no CHECK so new brands need no schema change.
  Metadata-only change (nullable column, no default): instant, no data rewrite.
  SQL RULE 2026-11-25: one batch, XACT_ABORT, LOCK_TIMEOUT 5000, validation, COMMIT or ROLLBACK + THROW.
  Rollback: 2026-12-10-my-dashboards-theme-rollback.sql
*/
SET NOCOUNT ON;
SET XACT_ABORT ON;
SET LOCK_TIMEOUT 5000;

IF DB_NAME() NOT IN (N'KRONOSDB_PRUEBAS', N'kronos_ci')
  THROW 53141, N'Unexpected database for this script.', 1;
IF OBJECT_ID(N'dbo.generated_page', N'U') IS NULL
  THROW 53142, N'Run 2026-12-10-my-dashboards-TEST.sql first.', 1;

BEGIN TRANSACTION;

IF COL_LENGTH(N'dbo.generated_page', N'theme') IS NULL
  ALTER TABLE dbo.generated_page ADD theme NVARCHAR(20) NULL;

IF COL_LENGTH(N'dbo.generated_page', N'theme') IS NULL
BEGIN
  ROLLBACK TRANSACTION;
  THROW 53143, N'Validation failed: generated_page.theme was not created.', 1;
END

COMMIT TRANSACTION;

SELECT COL_LENGTH(N'dbo.generated_page', N'theme') AS theme_bytes, @@TRANCOUNT AS open_transactions;
