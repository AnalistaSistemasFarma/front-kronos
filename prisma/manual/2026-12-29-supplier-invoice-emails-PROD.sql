/*
  MANUAL STEP (PRODUCTION), database KRONOSDB. NOT EXECUTED: needs the explicit authorization of the owner.
  Accounting addresses of the supplier invoice emails, taken from SENDMAILTOCONTABILIDAD of the SAPSEND of each company
  (given by the project owner on 2026-12-29).
  Every company is loaded OFF (active = 0): no email is sent until Accounting confirms the addresses and the company is
  turned on with the statement at the end. A company that already has a row is not touched.
  Run it after 2026-12-29-supplier-invoice-tables-PROD.sql. Its rollback also removes these rows.
  There is no TEST version on purpose: these are real addresses.
*/
SET NOCOUNT ON; SET XACT_ABORT ON; SET LOCK_TIMEOUT 5000;
IF DB_NAME() <> N'KRONOSDB' THROW 53711, N'Unexpected database.', 1;
IF OBJECT_ID(N'dbo.supplier_invoice_email_config', N'U') IS NULL
  THROW 53712, N'dbo.supplier_invoice_email_config is missing. Run the tables script first.', 1;

DECLARE @companies TABLE (id_company INT PRIMARY KEY, name_like NVARCHAR(50), emails NVARCHAR(500));
INSERT INTO @companies VALUES
  (1, N'FARMALOGICA%',       N'factura_electronica@farmalogica.com'),
  (2, N'LABORATORIOS RYAN%', N'auxiliar.contable@ryanlab.com,contabilidad@ryanlab.com'),
  (3, N'ONELATAMPHARMA%',    N'factura_electronica@farmalogica.com,lmr@farmalogica.com,wendy.acuna@farmalogica.com'),
  (6, N'MEDITRACK%',         N'factura_electronica@farmalogica.com,lmr@farmalogica.com,wendy.acuna@farmalogica.com'),
  (7, N'ABAMIA%',            N'factura_electronica@farmalogica.com,lmr@farmalogica.com,wendy.acuna@farmalogica.com'),
  (8, N'GSS%',               N'factura_electronica@farmalogica.com'),
  (9, N'KELAB%',             N'facturacion@kelabanalitica.com');
IF EXISTS (SELECT 1 FROM @companies x WHERE NOT EXISTS (SELECT 1 FROM dbo.company c WHERE c.id_company = x.id_company AND c.company LIKE x.name_like))
  THROW 53713, N'A company id does not match its name.', 1;

INSERT INTO dbo.supplier_invoice_email_config (company_id, accounting_emails, active)
SELECT x.id_company, x.emails, 0
  FROM @companies x
 WHERE NOT EXISTS (SELECT 1 FROM dbo.supplier_invoice_email_config e WHERE e.company_id = x.id_company);

SELECT c.id_company, c.company, e.accounting_emails, e.active
  FROM dbo.supplier_invoice_email_config e
  JOIN dbo.company c ON c.id_company = e.company_id
 ORDER BY c.id_company;

/*
  Turn on one company, once Accounting confirms its addresses:
    UPDATE dbo.supplier_invoice_email_config SET active = 1 WHERE company_id = <company>;
*/
