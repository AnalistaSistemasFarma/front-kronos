/*
  MANUAL STEP (TESTING), database KRONOSDB_PRUEBAS. NOT EXECUTED: needs the explicit authorization of the owner.
  Database objects of the supplier invoices module, all of them in schema.prisma:
    1. dbo.supplier_invoice_draft: who created each invoice draft in SynerLink and its department.
       The creator of an invoice cannot authorize it; without this table no invoice can be created.
    2. dbo.purchase_company_config.invoice_series: SAP series of the supplier invoices of each company.
    3. dbo.supplier_invoice_email_config: Accounting addresses of each company. Created EMPTY: no email is sent
       until a company has a row with active = 1.
  This database already has 1 and 2: here it only creates 3.
  Run it BEFORE the deploy. Idempotent, only adds. Rollback: 2026-12-29-supplier-invoice-tables-rollback.sql
*/
SET NOCOUNT ON; SET XACT_ABORT ON; SET LOCK_TIMEOUT 5000;
IF DB_NAME() <> N'KRONOSDB_PRUEBAS' THROW 53701, N'Unexpected database.', 1;
IF OBJECT_ID(N'dbo.purchase_company_config', N'U') IS NULL
  THROW 53702, N'dbo.purchase_company_config is missing. Run the purchase authorization script first.', 1;

BEGIN TRY
  BEGIN TRANSACTION;

  IF OBJECT_ID(N'dbo.supplier_invoice_draft', N'U') IS NULL
    CREATE TABLE dbo.supplier_invoice_draft (
      id                INT IDENTITY(1,1) NOT NULL,
      company_id        INT               NOT NULL,
      draft_doc_entry   INT               NOT NULL,
      created_by        NVARCHAR(1000)    NOT NULL,
      department_id     INT               NOT NULL,
      department_source VARCHAR(10)       NOT NULL,
      created_at        DATETIME2         NOT NULL CONSTRAINT supplier_invoice_draft_created_at_df DEFAULT GETDATE(),
      CONSTRAINT supplier_invoice_draft_pkey PRIMARY KEY CLUSTERED (id),
      CONSTRAINT supplier_invoice_draft_company_draft_key UNIQUE (company_id, draft_doc_entry),
      CONSTRAINT supplier_invoice_draft_department_source_check CHECK (department_source IN ('synerlink', 'sapsend'))
    );

  IF COL_LENGTH(N'dbo.purchase_company_config', N'invoice_series') IS NULL
    ALTER TABLE dbo.purchase_company_config ADD invoice_series INT NULL;

  IF OBJECT_ID(N'dbo.supplier_invoice_email_config', N'U') IS NULL
    CREATE TABLE dbo.supplier_invoice_email_config (
      company_id        INT           NOT NULL,
      accounting_emails NVARCHAR(500) NOT NULL,
      active            BIT           NOT NULL CONSTRAINT supplier_invoice_email_config_active_df DEFAULT 0,
      CONSTRAINT supplier_invoice_email_config_pkey PRIMARY KEY CLUSTERED (company_id)
    );

  COMMIT TRANSACTION;
END TRY
BEGIN CATCH
  IF @@TRANCOUNT > 0 ROLLBACK TRANSACTION;
  THROW;
END CATCH;

SELECT OBJECT_ID(N'dbo.supplier_invoice_draft', N'U') AS invoice_draft_table,
       COL_LENGTH(N'dbo.purchase_company_config', N'invoice_series') AS invoice_series_column,
       OBJECT_ID(N'dbo.supplier_invoice_email_config', N'U') AS email_config_table;

/*
  Later, one company at a time and only with the addresses confirmed by Accounting (in testing, only test addresses):
    INSERT INTO dbo.supplier_invoice_email_config (company_id, accounting_emails, active)
    VALUES (<company>, N'<address1>,<address2>', 1);
  To stop them: UPDATE dbo.supplier_invoice_email_config SET active = 0 WHERE company_id = <company>;
*/
