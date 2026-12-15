/*
  ROLLBACK — Biomedical engineering · bulk operations (2026-11-30). Deploy the previous CODE first.
  Refuses if a column has data unless: EXEC sp_set_session_context N'biomed_bulk_operations_rollback_accepts_loss', 1;
*/
SET XACT_ABORT ON;
SET NOCOUNT ON;
SET LOCK_TIMEOUT 5000;

IF DB_NAME() NOT IN (N'KRONOSDB', N'KRONOSDB_PRUEBAS', N'kronos_ci')
  THROW 51962, N'Unexpected database: this rollback only runs on KRONOSDB, KRONOSDB_PRUEBAS or kronos_ci.', 1;

DECLARE @n INT = 0;
IF COL_LENGTH(N'dbo.biomed_equipo', N'ship_to_code') IS NOT NULL
  EXEC sp_executesql N'SELECT @n = COUNT(*) FROM dbo.biomed_equipo WHERE scheduled_maintenance_date IS NOT NULL OR customer_code IS NOT NULL OR ship_to_code IS NOT NULL', N'@n INT OUTPUT', @n = @n OUTPUT;
SELECT DB_NAME() AS db, 'before' AS moment, @n AS rows_with_data;
IF @n > 0 AND ISNULL(CAST(SESSION_CONTEXT(N'biomed_bulk_operations_rollback_accepts_loss') AS INT), 0) <> 1
  THROW 51963, N'There are scheduled dates or SAP delivery points: set biomed_bulk_operations_rollback_accepts_loss to confirm.', 1;

BEGIN TRY
  BEGIN TRANSACTION;
  IF EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'biomed_equipment_company_scheduled_idx' AND object_id = OBJECT_ID(N'dbo.biomed_equipo')) DROP INDEX [biomed_equipment_company_scheduled_idx] ON [dbo].[biomed_equipo]; -- english-check-ignore: legacy table
  IF COL_LENGTH(N'dbo.biomed_equipo', N'ship_to_code') IS NOT NULL ALTER TABLE [dbo].[biomed_equipo] DROP COLUMN [ship_to_code]; -- english-check-ignore: legacy table
  IF COL_LENGTH(N'dbo.biomed_equipo', N'customer_code') IS NOT NULL ALTER TABLE [dbo].[biomed_equipo] DROP COLUMN [customer_code]; -- english-check-ignore: legacy table
  IF COL_LENGTH(N'dbo.biomed_equipo', N'scheduled_maintenance_date') IS NOT NULL ALTER TABLE [dbo].[biomed_equipo] DROP COLUMN [scheduled_maintenance_date]; -- english-check-ignore: legacy table
  COMMIT TRANSACTION;
END TRY
BEGIN CATCH
  IF @@TRANCOUNT > 0 ROLLBACK TRANSACTION;
  THROW;
END CATCH;
SELECT DB_NAME() AS db, 'after' AS moment, COL_LENGTH(N'dbo.biomed_equipo', N'ship_to_code') AS ship_to_col;
