-- REVERSA de 2026-12-10-sales-line-discount (PRUEBAS o PROD): quita la columna y su default.
SET XACT_ABORT ON; SET NOCOUNT ON; SET LOCK_TIMEOUT 10000;
IF COL_LENGTH(N'dbo.sales_company_config', N'allow_line_discount') IS NOT NULL
BEGIN ALTER TABLE dbo.sales_company_config DROP CONSTRAINT sales_company_config_line_discount_df; ALTER TABLE dbo.sales_company_config DROP COLUMN allow_line_discount; END
