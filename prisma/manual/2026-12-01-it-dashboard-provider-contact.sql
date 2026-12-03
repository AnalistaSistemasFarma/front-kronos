/*
  Dashboard TI - provider contact (2026-12-01). Run AFTER the earlier it-dashboard scripts.
  Adds provider_tax_id (NIT), contact_name, contact_phone and contact_email to
  company_internet and company_telephony («Contacto» button of each provider).

  - Checks the database before any change (@expected_db).
  - Idempotent.
  - One transaction: COMMIT only if the validation passes, otherwise
    ROLLBACK + THROW. Never leaves a transaction open.

  PRUEBAS: applied in KRONOSDB_PRUEBAS on 2026-12-01.
  PRODUCTION: change @expected_db to N'KRONOSDB'; run by the authorized
  operator (Nicolas Rivera or Cristian Baldion). Rollback at the end.
*/
SET NOCOUNT ON;
SET XACT_ABORT ON;
SET LOCK_TIMEOUT 5000;

DECLARE @expected_db sysname = N'KRONOSDB_PRUEBAS';   -- production: N'KRONOSDB'
DECLARE @current_db sysname = DB_NAME();
IF @current_db <> @expected_db
BEGIN
  RAISERROR(N'Wrong database: %s (expected %s). Nothing was changed.', 16, 1, @current_db, @expected_db);
  RETURN;
END;
IF OBJECT_ID(N'dbo.company_internet', N'U') IS NULL OR OBJECT_ID(N'dbo.company_telephony', N'U') IS NULL
BEGIN
  RAISERROR(N'Run the earlier it-dashboard scripts first. Nothing was changed.', 16, 1);
  RETURN;
END;

BEGIN TRY
  BEGIN TRAN;

  IF COL_LENGTH(N'dbo.company_internet', N'provider_tax_id') IS NULL
    EXEC (N'ALTER TABLE dbo.company_internet ADD provider_tax_id nvarchar(30) NULL, contact_name nvarchar(150) NULL,
            contact_phone nvarchar(50) NULL, contact_email nvarchar(254) NULL;');

  IF COL_LENGTH(N'dbo.company_telephony', N'provider_tax_id') IS NULL
    EXEC (N'ALTER TABLE dbo.company_telephony ADD provider_tax_id nvarchar(30) NULL, contact_name nvarchar(150) NULL,
            contact_phone nvarchar(50) NULL, contact_email nvarchar(254) NULL;');

  IF COL_LENGTH(N'dbo.company_internet', N'contact_email') IS NULL
     OR COL_LENGTH(N'dbo.company_telephony', N'contact_email') IS NULL
  BEGIN
    ROLLBACK TRAN;
    THROW 50001, N'Validation failed. Nothing was changed.', 1;
  END;

  COMMIT TRAN;
END TRY
BEGIN CATCH
  IF @@TRANCOUNT > 0 ROLLBACK TRAN;
  THROW;
END CATCH;

SELECT DB_NAME() AS db,
  COL_LENGTH(N'dbo.company_internet', N'provider_tax_id') AS internet_tax_id,
  COL_LENGTH(N'dbo.company_telephony', N'provider_tax_id') AS telephony_tax_id;

/* ROLLBACK (same rules: one batch, COMMIT or ROLLBACK in it)
SET XACT_ABORT ON;
SET LOCK_TIMEOUT 5000;
BEGIN TRY
  BEGIN TRAN;
  ALTER TABLE dbo.company_internet DROP COLUMN provider_tax_id, contact_name, contact_phone, contact_email;
  ALTER TABLE dbo.company_telephony DROP COLUMN provider_tax_id, contact_name, contact_phone, contact_email;
  COMMIT TRAN;
END TRY
BEGIN CATCH
  IF @@TRANCOUNT > 0 ROLLBACK TRAN;
  THROW;
END CATCH;
*/
