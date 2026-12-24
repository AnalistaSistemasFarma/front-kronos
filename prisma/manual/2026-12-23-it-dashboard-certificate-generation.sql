/*
  Dashboard TI - Software: generation date and period of certificates (2026-12-23).
  Adds it_software.generation_date and it_software.generation_months (1, 3, 6 or 12). The next
  generation date is computed by the application. No record changes.

  - Checks the database before any change (@expected_db).
  - Idempotent.
  - One transaction: COMMIT only if the validation passes, otherwise
    ROLLBACK + THROW. Never leaves a transaction open.

  PRUEBAS: applied in KRONOSDB_PRUEBAS on 2026-12-23.
  PRODUCTION: change @expected_db to N'KRONOSDB'; run by the authorized
  operator (Nicolas Rivera or Cristian Baldion) BEFORE the code. Rollback at the end.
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

BEGIN TRY
  BEGIN TRAN;

  IF COL_LENGTH(N'dbo.it_software', N'generation_date') IS NULL
    EXEC (N'ALTER TABLE dbo.it_software ADD generation_date date NULL;');
  IF COL_LENGTH(N'dbo.it_software', N'generation_months') IS NULL
    EXEC (N'ALTER TABLE dbo.it_software ADD generation_months int NULL CONSTRAINT CK_it_software_generation_months CHECK (generation_months IN (1, 3, 6, 12));');

  IF COL_LENGTH(N'dbo.it_software', N'generation_date') IS NULL OR COL_LENGTH(N'dbo.it_software', N'generation_months') IS NULL
    THROW 50001, N'Validation failed. Nothing was changed.', 1;

  COMMIT TRAN;
END TRY
BEGIN CATCH
  IF @@TRANCOUNT > 0 ROLLBACK TRAN;
  THROW;
END CATCH;

SELECT DB_NAME() AS db, COL_LENGTH(N'dbo.it_software', N'generation_date') AS generation_date,
  COL_LENGTH(N'dbo.it_software', N'generation_months') AS generation_months;

/* ROLLBACK (only after going back to the previous code; deletes the dates that were typed)
SET XACT_ABORT ON;
SET LOCK_TIMEOUT 5000;
BEGIN TRY
  BEGIN TRAN;
  ALTER TABLE dbo.it_software DROP CONSTRAINT CK_it_software_generation_months;
  ALTER TABLE dbo.it_software DROP COLUMN generation_date, generation_months;
  COMMIT TRAN;
END TRY
BEGIN CATCH
  IF @@TRANCOUNT > 0 ROLLBACK TRAN;
  THROW;
END CATCH;
*/
