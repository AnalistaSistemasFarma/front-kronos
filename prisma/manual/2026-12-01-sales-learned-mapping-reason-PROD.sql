/*
  Sales - user's reason for a learned item mapping (SynerLink, Nicolás Rivera, 2026-12-01).
  Adds dbo.sales_item_mapping_learned.reason and dbo.sales_item_mapping_learned_log.reason:
  why the user chose that item for the PO line, in their own words (training data for the agent).

  - Checks the database before any change (@expected_db).
  - Idempotent: adds each column only if it does not exist.
  - Additive only: nullable columns (metadata change, no data rewrite, no data change).
  - One batch, one transaction, XACT_ABORT + LOCK_TIMEOUT 5000: COMMIT only if both columns exist
    afterwards, otherwise ROLLBACK + THROW. Never leaves a transaction open.
  - Requires 2026-11-27-ventas-mapeo-aprendido (the tables).

  PRODUCTION: KRONOSDB. Back up the two tables (COPY_ONLY backup) before running. TEST: use the -TEST file.
  Rollback: 2026-12-01-sales-learned-mapping-reason-rollback.sql
*/
SET NOCOUNT ON;
SET XACT_ABORT ON;
SET LOCK_TIMEOUT 5000;

DECLARE @expected_db sysname = N'KRONOSDB';
DECLARE @current_db sysname = DB_NAME();
IF @current_db <> @expected_db
BEGIN
  RAISERROR(N'Wrong database: %s (expected %s). Nothing was changed.', 16, 1, @current_db, @expected_db);
  RETURN;
END;

IF OBJECT_ID(N'dbo.sales_item_mapping_learned', N'U') IS NULL OR OBJECT_ID(N'dbo.sales_item_mapping_learned_log', N'U') IS NULL
BEGIN
  RAISERROR(N'The learned mapping tables do not exist: run 2026-11-27-ventas-mapeo-aprendido first. Nothing was changed.', 16, 1);
  RETURN;
END;

SELECT N'BEFORE' AS moment,
       COL_LENGTH(N'dbo.sales_item_mapping_learned', N'reason') AS mapping_reason,
       COL_LENGTH(N'dbo.sales_item_mapping_learned_log', N'reason') AS log_reason;

BEGIN TRY
  BEGIN TRAN;

  IF COL_LENGTH(N'dbo.sales_item_mapping_learned', N'reason') IS NULL
    ALTER TABLE dbo.sales_item_mapping_learned ADD reason nvarchar(1000) NULL;

  IF COL_LENGTH(N'dbo.sales_item_mapping_learned_log', N'reason') IS NULL
    ALTER TABLE dbo.sales_item_mapping_learned_log ADD reason nvarchar(1000) NULL;

  IF COL_LENGTH(N'dbo.sales_item_mapping_learned', N'reason') IS NULL OR COL_LENGTH(N'dbo.sales_item_mapping_learned_log', N'reason') IS NULL
  BEGIN
    ROLLBACK TRAN;
    THROW 50001, N'Validation failed: the reason columns were not added. Rolled back.', 1;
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
