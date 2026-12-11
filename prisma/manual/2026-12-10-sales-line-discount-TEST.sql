-- Ventas: descuento por línea en la oferta, habilitado por empresa (Meditrack). TEST. 2026-12-10.
-- Solo AGREGA una columna con valor por defecto 0 (aditivo, idempotente). Solo activa Meditrack.
--   allow_line_discount BIT (0): el usuario puede escribir un % de descuento en cada línea; viaja a SAP (DiscountPercent).
-- REVERSA: 2026-12-10-sales-line-discount-rollback.sql
SET XACT_ABORT ON; SET NOCOUNT ON; SET LOCK_TIMEOUT 10000;
IF DB_NAME() NOT IN (N'KRONOSDB_PRUEBAS', N'kronos_ci') THROW 51500, N'Base no esperada para este script.', 1;
IF OBJECT_ID(N'dbo.sales_company_config', N'U') IS NULL THROW 51501, N'Falta la tabla dbo.sales_company_config.', 1;
IF COL_LENGTH(N'dbo.sales_company_config', N'allow_line_discount') IS NULL
  ALTER TABLE dbo.sales_company_config ADD allow_line_discount BIT NOT NULL CONSTRAINT sales_company_config_line_discount_df DEFAULT 0;
GO
SET XACT_ABORT ON; SET NOCOUNT ON; SET LOCK_TIMEOUT 10000;
UPDATE c SET allow_line_discount = 1
FROM dbo.sales_company_config c JOIN dbo.company co ON co.id_company = c.id_company
WHERE UPPER(co.company) LIKE N'%MEDITRACK%' AND c.allow_line_discount = 0;
GO
SELECT c.id_company, co.company, c.activo, c.descripcion_editable, c.allow_line_discount
FROM dbo.sales_company_config c JOIN dbo.company co ON co.id_company = c.id_company;
