/*
  ROLLBACK of 2026-12-17-sales-service-coding (TEST or PROD).
  Turns the flag off for every company, removes the permission subprocess (and its grants), drops the discount
  tables and the two config columns. The discount rows are lost: export them first if they must be kept
  (SELECT * FROM dbo.sales_service_discount / dbo.sales_service_discount_log).
  Turning the flag off alone (first batch) is enough to go back to the previous offer form without losing data.
*/
SET XACT_ABORT ON; SET NOCOUNT ON; SET LOCK_TIMEOUT 5000;
IF DB_NAME() NOT IN (N'KRONOSDB', N'KRONOSDB_PRUEBAS', N'kronos_ci') THROW 51710, N'Unexpected database for this script.', 1;
BEGIN TRANSACTION;
IF COL_LENGTH(N'dbo.sales_company_config', N'service_coding_enabled') IS NOT NULL
  EXEC sp_executesql N'UPDATE dbo.sales_company_config SET service_coding_enabled = 0 WHERE service_coding_enabled = 1;';
DELETE suc FROM dbo.subprocess_user_company suc JOIN dbo.subprocess s ON s.id_subprocess = suc.id_subprocess WHERE s.subprocess_url = N'/process/sales/service-coding';
DELETE FROM dbo.subprocess WHERE subprocess_url = N'/process/sales/service-coding';
IF EXISTS (SELECT 1 FROM dbo.subprocess WHERE subprocess_url = N'/process/sales/service-coding') BEGIN ROLLBACK TRANSACTION; THROW 51711, N'Subprocess still present: rolled back.', 1; END
COMMIT TRANSACTION;
GO
SET XACT_ABORT ON; SET NOCOUNT ON; SET LOCK_TIMEOUT 5000;
BEGIN TRANSACTION;
IF OBJECT_ID(N'dbo.sales_service_discount_log', N'U') IS NOT NULL DROP TABLE dbo.sales_service_discount_log;
IF OBJECT_ID(N'dbo.sales_service_discount', N'U') IS NOT NULL DROP TABLE dbo.sales_service_discount;
IF COL_LENGTH(N'dbo.sales_company_config', N'service_type_rule') IS NOT NULL ALTER TABLE dbo.sales_company_config DROP COLUMN service_type_rule;
IF COL_LENGTH(N'dbo.sales_company_config', N'service_coding_enabled') IS NOT NULL
BEGIN
  ALTER TABLE dbo.sales_company_config DROP CONSTRAINT sales_company_config_service_coding_df;
  ALTER TABLE dbo.sales_company_config DROP COLUMN service_coding_enabled;
END
IF OBJECT_ID(N'dbo.sales_service_discount', N'U') IS NOT NULL OR COL_LENGTH(N'dbo.sales_company_config', N'service_coding_enabled') IS NOT NULL
BEGIN ROLLBACK TRANSACTION; THROW 51712, N'Objects still present: rolled back.', 1; END
COMMIT TRANSACTION;
GO
SELECT @@TRANCOUNT AS open_transactions;
