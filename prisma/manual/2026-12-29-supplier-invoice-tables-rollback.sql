/*
  ROLLBACK of 2026-12-29-supplier-invoice-tables. Run it only after the previous version of the code is live.
  Drops the email addresses. dbo.supplier_invoice_draft is dropped only when it is empty: it is the only record of who
  created each invoice. invoice_series stays: the code already in use reads it.
*/
SET NOCOUNT ON; SET XACT_ABORT ON; SET LOCK_TIMEOUT 5000;
IF DB_NAME() NOT IN (N'KRONOSDB', N'KRONOSDB_PRUEBAS') THROW 53703, N'Unexpected database.', 1;

BEGIN TRY
  BEGIN TRANSACTION;

  IF OBJECT_ID(N'dbo.supplier_invoice_email_config', N'U') IS NOT NULL DROP TABLE dbo.supplier_invoice_email_config;

  IF OBJECT_ID(N'dbo.supplier_invoice_draft', N'U') IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM dbo.supplier_invoice_draft)
    DROP TABLE dbo.supplier_invoice_draft;

  COMMIT TRANSACTION;
END TRY
BEGIN CATCH
  IF @@TRANCOUNT > 0 ROLLBACK TRANSACTION;
  THROW;
END CATCH;
