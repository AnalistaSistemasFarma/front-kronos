/*
  Dashboard TI - NOC automatic case (2026-12-01). Run AFTER 2026-12-01-it-dashboard-noc.sql.
  Adds it_noc_target.id_case: last help-desk case opened because the service was down
  (one case per outage).

  - Checks the database before any change (@expected_db).
  - Idempotent.
  - One transaction: COMMIT only if the validation passes, otherwise
    ROLLBACK + THROW. Never leaves a transaction open.

  PRUEBAS: applied in KRONOSDB_PRUEBAS on 2026-12-01.
  PRODUCTION: change @expected_db to N'KRONOSDB'; run by the authorized
  operator (Nicolas Rivera or Cristian Baldion). Rollback at the end.

  The case uses, by name: category «Soporte Area De Sistemas», subcategory
  «Validación de Servicios», activity «Revisión de servicios sede Admin» and
  department «SISTEMAS…». If one is missing in the database no case is created
  (the check goes on and the server log says why).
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
IF OBJECT_ID(N'dbo.it_noc_target', N'U') IS NULL
BEGIN
  RAISERROR(N'Run 2026-12-01-it-dashboard-noc.sql first. Nothing was changed.', 16, 1);
  RETURN;
END;

BEGIN TRY
  BEGIN TRAN;

  IF COL_LENGTH(N'dbo.it_noc_target', N'id_case') IS NULL
    EXEC (N'ALTER TABLE dbo.it_noc_target ADD id_case int NULL;');

  IF COL_LENGTH(N'dbo.it_noc_target', N'id_case') IS NULL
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

SELECT DB_NAME() AS db, COL_LENGTH(N'dbo.it_noc_target', N'id_case') AS id_case,
  (SELECT COUNT(*) FROM dbo.activity a JOIN dbo.subcategory s ON s.id_subcategory = a.id_subcategory
    WHERE s.subcategory = N'Validación de Servicios' AND a.activity = N'Revisión de servicios sede Admin') AS activity_found;

/* ROLLBACK (same rules)
SET XACT_ABORT ON;
SET LOCK_TIMEOUT 5000;
BEGIN TRY
  BEGIN TRAN;
  ALTER TABLE dbo.it_noc_target DROP COLUMN id_case;
  COMMIT TRAN;
END TRY
BEGIN CATCH
  IF @@TRANCOUNT > 0 ROLLBACK TRAN;
  THROW;
END CATCH;
*/
