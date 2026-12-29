/*
  MANUAL STEP (PRODUCTION), database KRONOSDB. NOT EXECUTED: needs the explicit authorization of the owner.
  SAP series of the supplier invoices of each company, same as SERIES_INVOICES of its SAPSEND and as the testing database.
  Run it after:
    1. 2026-12-29-supplier-invoice-tables-PROD.sql   (creates the column)
    2. 2026-12-29-purchase-request-flow-PROD.sql     (creates the row of each company)
  Only fills companies without series; it stops when one already has another value. No DDL.
  Rollback: UPDATE dbo.purchase_company_config SET invoice_series = NULL;
*/
SET NOCOUNT ON; SET XACT_ABORT ON; SET LOCK_TIMEOUT 5000;
IF DB_NAME() <> N'KRONOSDB' THROW 53721, N'Unexpected database.', 1;
IF COL_LENGTH(N'dbo.purchase_company_config', N'invoice_series') IS NULL
  THROW 53722, N'The column invoice_series is missing. Run the tables script first.', 1;

DECLARE @series TABLE (id_company INT PRIMARY KEY, name_like NVARCHAR(50), invoice_series INT);
INSERT INTO @series VALUES
  (1, N'FARMALOGICA%',       92),
  (2, N'LABORATORIOS RYAN%', 14),
  (3, N'ONELATAMPHARMA%',    14),
  (6, N'MEDITRACK%',        124),
  (7, N'ABAMIA%',            80),
  (8, N'GSS%',               76),
  (9, N'KELAB%',             79);
IF EXISTS (SELECT 1 FROM @series x WHERE NOT EXISTS (SELECT 1 FROM dbo.company c WHERE c.id_company = x.id_company AND c.company LIKE x.name_like))
  THROW 53723, N'A company id does not match its name.', 1;
IF EXISTS (SELECT 1 FROM @series x WHERE NOT EXISTS (SELECT 1 FROM dbo.purchase_company_config p WHERE p.id_company = x.id_company))
  THROW 53724, N'A company has no purchase configuration. Run the purchase request flow script first.', 1;
IF EXISTS (SELECT 1 FROM @series x JOIN dbo.purchase_company_config p ON p.id_company = x.id_company WHERE p.invoice_series <> x.invoice_series)
  THROW 53725, N'A company already has another series. Review it by hand.', 1;

UPDATE p SET invoice_series = x.invoice_series
  FROM dbo.purchase_company_config p
  JOIN @series x ON x.id_company = p.id_company
 WHERE p.invoice_series IS NULL;

SELECT c.id_company, c.company, p.invoice_series
  FROM dbo.purchase_company_config p
  JOIN dbo.company c ON c.id_company = p.id_company
 ORDER BY c.id_company;
