/*
  Dashboard TI - Software category «development» (2026-12-23). Run AFTER 2026-11-30-it-dashboard-batch1.sql.
  Replaces CK_it_software_category so it_software.category also accepts «development». No record changes.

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
IF COL_LENGTH(N'dbo.it_software', N'category') IS NULL
BEGIN
  RAISERROR(N'Run 2026-11-30-it-dashboard-batch1.sql first. Nothing was changed.', 16, 1);
  RETURN;
END;

BEGIN TRY
  BEGIN TRAN;

  IF NOT EXISTS (SELECT 1 FROM sys.check_constraints WHERE name = N'CK_it_software_category'
                 AND parent_object_id = OBJECT_ID(N'dbo.it_software') AND definition LIKE N'%development%')
  BEGIN
    IF OBJECT_ID(N'dbo.CK_it_software_category', N'C') IS NOT NULL
      ALTER TABLE dbo.it_software DROP CONSTRAINT CK_it_software_category;
    ALTER TABLE dbo.it_software WITH CHECK ADD CONSTRAINT CK_it_software_category
      CHECK (category IN (N'licenciado', N'open_source', N'free', N'development'));
  END;

  IF NOT EXISTS (SELECT 1 FROM sys.check_constraints WHERE name = N'CK_it_software_category'
                 AND parent_object_id = OBJECT_ID(N'dbo.it_software') AND definition LIKE N'%development%')
    THROW 50001, N'Validation failed. Nothing was changed.', 1;

  COMMIT TRAN;
END TRY
BEGIN CATCH
  IF @@TRANCOUNT > 0 ROLLBACK TRAN;
  THROW;
END CATCH;

SELECT DB_NAME() AS db, name, definition FROM sys.check_constraints WHERE name = N'CK_it_software_category';

/* ROLLBACK (only after going back to the previous code; fails if a record uses «development»)
SET XACT_ABORT ON;
SET LOCK_TIMEOUT 5000;
BEGIN TRY
  BEGIN TRAN;
  ALTER TABLE dbo.it_software DROP CONSTRAINT CK_it_software_category;
  ALTER TABLE dbo.it_software WITH CHECK ADD CONSTRAINT CK_it_software_category
    CHECK (category IN (N'licenciado', N'open_source', N'free'));
  COMMIT TRAN;
END TRY
BEGIN CATCH
  IF @@TRANCOUNT > 0 ROLLBACK TRAN;
  THROW;
END CATCH;
*/
