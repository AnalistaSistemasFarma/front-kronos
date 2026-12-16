/*
  ROLLBACK — Biomedical engineering · returns and software version (2026-12-14). Deploy the previous CODE first.
  Equipment in status «devuelto» must be moved first (the previous code does not know that status).
  Refuses if there is data unless: EXEC sp_set_session_context N'biomed_returns_rollback_accepts_loss', 1;
*/
SET XACT_ABORT ON;
SET NOCOUNT ON;
SET LOCK_TIMEOUT 5000;

IF DB_NAME() NOT IN (N'KRONOSDB', N'KRONOSDB_PRUEBAS', N'kronos_ci')
  THROW 51972, N'Unexpected database: this rollback only runs on KRONOSDB, KRONOSDB_PRUEBAS or kronos_ci.', 1;

DECLARE @n INT = 0, @r INT = 0, @returned INT = 0;
IF COL_LENGTH(N'dbo.biomed_equipo', N'returned_from_customer') IS NOT NULL
  EXEC sp_executesql N'SELECT @n = COUNT(*) FROM dbo.biomed_equipo WHERE software_version IS NOT NULL OR return_reason IS NOT NULL OR returned_at IS NOT NULL OR returned_from_customer IS NOT NULL', N'@n INT OUTPUT', @n = @n OUTPUT;
IF OBJECT_ID(N'dbo.biomed_return_reason', N'U') IS NOT NULL
  EXEC sp_executesql N'SELECT @r = COUNT(*) FROM dbo.biomed_return_reason', N'@r INT OUTPUT', @r = @r OUTPUT;
SELECT @returned = COUNT(*) FROM dbo.biomed_equipo WHERE estado = N'devuelto'; -- english-check-ignore: legacy table
SELECT DB_NAME() AS db, 'before' AS moment, @n AS equipment_with_data, @r AS reasons, @returned AS returned_equipment;
IF @returned > 0
  THROW 51973, N'There is equipment in status devuelto: move it to stock or damaged before the rollback.', 1;
IF (@n > 0 OR @r > 0) AND ISNULL(CAST(SESSION_CONTEXT(N'biomed_returns_rollback_accepts_loss') AS INT), 0) <> 1
  THROW 51974, N'There are software versions, returns or reasons: set biomed_returns_rollback_accepts_loss to confirm.', 1;

BEGIN TRY
  BEGIN TRANSACTION;
  IF COL_LENGTH(N'dbo.biomed_equipo', N'returned_from_customer') IS NOT NULL ALTER TABLE [dbo].[biomed_equipo] DROP COLUMN [returned_from_customer]; -- english-check-ignore: legacy table
  IF COL_LENGTH(N'dbo.biomed_equipo', N'returned_at') IS NOT NULL ALTER TABLE [dbo].[biomed_equipo] DROP COLUMN [returned_at]; -- english-check-ignore: legacy table
  IF COL_LENGTH(N'dbo.biomed_equipo', N'return_reason') IS NOT NULL ALTER TABLE [dbo].[biomed_equipo] DROP COLUMN [return_reason]; -- english-check-ignore: legacy table
  IF COL_LENGTH(N'dbo.biomed_equipo', N'software_version') IS NOT NULL ALTER TABLE [dbo].[biomed_equipo] DROP COLUMN [software_version]; -- english-check-ignore: legacy table
  IF OBJECT_ID(N'dbo.biomed_return_reason', N'U') IS NOT NULL DROP TABLE [dbo].[biomed_return_reason];
  COMMIT TRANSACTION;
END TRY
BEGIN CATCH
  IF @@TRANCOUNT > 0 ROLLBACK TRANSACTION;
  THROW;
END CATCH;
SELECT DB_NAME() AS db, 'after' AS moment, OBJECT_ID(N'dbo.biomed_return_reason', N'U') AS reason_table;
