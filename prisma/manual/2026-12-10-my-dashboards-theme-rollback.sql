/* Rollback of 2026-12-10-my-dashboards-theme-{TEST,PROD}.sql: drops generated_page.theme (pages go back to the GSS look). */
SET NOCOUNT ON;
SET XACT_ABORT ON;
SET LOCK_TIMEOUT 5000;
BEGIN TRANSACTION;
IF COL_LENGTH(N'dbo.generated_page', N'theme') IS NOT NULL
  ALTER TABLE dbo.generated_page DROP COLUMN theme;
IF COL_LENGTH(N'dbo.generated_page', N'theme') IS NOT NULL
BEGIN
  ROLLBACK TRANSACTION;
  THROW 53144, N'Validation failed: generated_page.theme still exists.', 1;
END
COMMIT TRANSACTION;
SELECT @@TRANCOUNT AS open_transactions;
