/*
  ROLLBACK — Biomedical engineering · schedule administrators and responsible engineer (2026-12-15). Deploy the previous CODE first.
  Removes the marker grants, the marker subprocess and the column.
  Refuses if there is data unless: EXEC sp_set_session_context N'biomed_schedule_admin_rollback_accepts_loss', 1;
*/
SET XACT_ABORT ON;
SET NOCOUNT ON;
SET LOCK_TIMEOUT 5000;

IF DB_NAME() NOT IN (N'KRONOSDB', N'KRONOSDB_PRUEBAS', N'kronos_ci')
  THROW 51983, N'Unexpected database: this rollback only runs on KRONOSDB, KRONOSDB_PRUEBAS or kronos_ci.', 1;

DECLARE @n INT = 0;
IF COL_LENGTH(N'dbo.biomed_equipo', N'scheduled_engineer_email') IS NOT NULL
  EXEC sp_executesql N'SELECT @n = COUNT(*) FROM dbo.biomed_equipo WHERE scheduled_engineer_email IS NOT NULL', N'@n INT OUTPUT', @n = @n OUTPUT;
DECLARE @grants INT = (SELECT COUNT(*) FROM [dbo].[subprocess_user_company] suc JOIN [dbo].[subprocess] s ON s.id_subprocess = suc.id_subprocess WHERE s.subprocess_url = N'/process/sgc-documental/biomedica/admin');
SELECT DB_NAME() AS db, 'before' AS moment, @n AS equipment_with_engineer, @grants AS admin_grants;
IF (@n > 0 OR @grants > 0) AND ISNULL(CAST(SESSION_CONTEXT(N'biomed_schedule_admin_rollback_accepts_loss') AS INT), 0) <> 1
  THROW 51984, N'There are responsible engineers or administrator grants: set biomed_schedule_admin_rollback_accepts_loss to confirm.', 1;

BEGIN TRY
  BEGIN TRANSACTION;
  DELETE suc FROM [dbo].[subprocess_user_company] suc JOIN [dbo].[subprocess] s ON s.id_subprocess = suc.id_subprocess WHERE s.subprocess_url = N'/process/sgc-documental/biomedica/admin';
  DELETE FROM [dbo].[subprocess] WHERE subprocess_url = N'/process/sgc-documental/biomedica/admin';
  IF COL_LENGTH(N'dbo.biomed_equipo', N'scheduled_engineer_email') IS NOT NULL ALTER TABLE [dbo].[biomed_equipo] DROP COLUMN [scheduled_engineer_email]; -- english-check-ignore: legacy table
  COMMIT TRANSACTION;
END TRY
BEGIN CATCH
  IF @@TRANCOUNT > 0 ROLLBACK TRANSACTION;
  THROW;
END CATCH;
SELECT DB_NAME() AS db, 'after' AS moment, COL_LENGTH(N'dbo.biomed_equipo', N'scheduled_engineer_email') AS engineer_col;
