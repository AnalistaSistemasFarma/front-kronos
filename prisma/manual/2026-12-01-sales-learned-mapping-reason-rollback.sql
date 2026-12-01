/*
  Rollback of 2026-12-01-sales-learned-mapping-reason.
  Drops the reason columns (the users' reasons are lost: export them first if needed).
  Deploy the previous front-kronos version first (or remove the columns from objetos-requeridos.json).
  Set @expected_db to N'KRONOSDB_PRUEBAS' or N'KRONOSDB'. One batch, XACT_ABORT, LOCK_TIMEOUT 5000, COMMIT/ROLLBACK.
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
  IF COL_LENGTH(N'dbo.sales_item_mapping_learned_log', N'reason') IS NOT NULL ALTER TABLE dbo.sales_item_mapping_learned_log DROP COLUMN reason;
  IF COL_LENGTH(N'dbo.sales_item_mapping_learned', N'reason') IS NOT NULL ALTER TABLE dbo.sales_item_mapping_learned DROP COLUMN reason;
  IF COL_LENGTH(N'dbo.sales_item_mapping_learned', N'reason') IS NOT NULL OR COL_LENGTH(N'dbo.sales_item_mapping_learned_log', N'reason') IS NOT NULL
  BEGIN
    ROLLBACK TRAN;
    THROW 50002, N'Validation failed: the reason columns still exist. Rolled back.', 1;
  END;
  COMMIT TRAN;
END TRY
BEGIN CATCH
  IF @@TRANCOUNT > 0 ROLLBACK TRAN;
  THROW;
END CATCH;

SELECT N'AFTER' AS moment,
       COL_LENGTH(N'dbo.sales_item_mapping_learned', N'reason') AS mapping_reason,
       COL_LENGTH(N'dbo.sales_item_mapping_learned_log', N'reason') AS log_reason;
