/*
  REVERSAL — Biomedical engineering · spare parts and supplies (2026-11-26). Deploy the previous CODE first.
  Refuses if there is data unless: EXEC sp_set_session_context N'biomed_spare_parts_rollback_accepts_loss', 1;
*/
SET XACT_ABORT ON;
SET NOCOUNT ON;
SET LOCK_TIMEOUT 5000;

IF DB_NAME() NOT IN (N'KRONOSDB', N'KRONOSDB_PRUEBAS', N'kronos_ci')
  THROW 51599, N'Unexpected database: this reversal only runs on KRONOSDB, KRONOSDB_PRUEBAS or kronos_ci.', 1;

DECLARE @parts INT = 0, @movs INT = 0;
IF OBJECT_ID(N'dbo.biomed_spare_part', N'U') IS NOT NULL EXEC sp_executesql N'SELECT @n = COUNT(*) FROM dbo.biomed_spare_part', N'@n INT OUTPUT', @n = @parts OUTPUT;
IF OBJECT_ID(N'dbo.biomed_spare_part_movement', N'U') IS NOT NULL EXEC sp_executesql N'SELECT @n = COUNT(*) FROM dbo.biomed_spare_part_movement', N'@n INT OUTPUT', @n = @movs OUTPUT;
SELECT DB_NAME() AS db, 'before' AS moment, @parts AS spare_parts, @movs AS movements;
IF (@parts > 0 OR @movs > 0) AND ISNULL(CAST(SESSION_CONTEXT(N'biomed_spare_parts_rollback_accepts_loss') AS INT), 0) <> 1
  THROW 51600, N'There are spare parts or movements: set biomed_spare_parts_rollback_accepts_loss to confirm.', 1;

BEGIN TRY
  BEGIN TRANSACTION;
  IF OBJECT_ID(N'dbo.biomed_spare_part_movement_insert_only', N'TR') IS NOT NULL DROP TRIGGER [dbo].[biomed_spare_part_movement_insert_only];
  IF OBJECT_ID(N'dbo.biomed_spare_part_movement', N'U') IS NOT NULL DROP TABLE [dbo].[biomed_spare_part_movement];
  IF OBJECT_ID(N'dbo.biomed_spare_part', N'U') IS NOT NULL DROP TABLE [dbo].[biomed_spare_part];
  COMMIT TRANSACTION;
END TRY
BEGIN CATCH
  IF @@TRANCOUNT > 0 ROLLBACK TRANSACTION;
  THROW;
END CATCH;
SELECT DB_NAME() AS db, 'after' AS moment, OBJECT_ID(N'dbo.biomed_spare_part', N'U') AS biomed_spare_part;
