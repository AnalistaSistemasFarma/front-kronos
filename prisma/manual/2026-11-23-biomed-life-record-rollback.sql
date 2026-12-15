/*
  REVERSAL — Biomedical engineering · life record and maintenance (2026-11-23). Deploy the previous CODE first.
  Refuses if there is data unless: EXEC sp_set_session_context N'biomed_life_record_rollback_accepts_loss', 1;
*/
SET XACT_ABORT ON;
SET NOCOUNT ON;
SET LOCK_TIMEOUT 5000;

IF DB_NAME() NOT IN (N'KRONOSDB', N'KRONOSDB_PRUEBAS', N'kronos_ci')
  THROW 51594, N'Unexpected database: this reversal only runs on KRONOSDB, KRONOSDB_PRUEBAS or kronos_ci.', 1;

DECLARE @maint INT = 0, @data INT = 0, @reg INT = 0;
IF OBJECT_ID(N'dbo.biomed_maintenance', N'U') IS NOT NULL EXEC sp_executesql N'SELECT @n = COUNT(*) FROM dbo.biomed_maintenance', N'@n INT OUTPUT', @n = @maint OUTPUT;
IF COL_LENGTH(N'dbo.biomed_equipo', N'maintenance_interval_months') IS NOT NULL
  EXEC sp_executesql N'SELECT @n = COUNT(*) FROM dbo.biomed_equipo WHERE intake_date IS NOT NULL OR useful_life_years IS NOT NULL OR maintenance_interval_months IS NOT NULL', N'@n INT OUTPUT', @n = @data OUTPUT;
IF COL_LENGTH(N'dbo.biomed_registro', N'equipment_json') IS NOT NULL
  EXEC sp_executesql N'SELECT @n = COUNT(*) FROM dbo.biomed_registro WHERE equipment_id IS NOT NULL OR equipment_json IS NOT NULL', N'@n INT OUTPUT', @n = @reg OUTPUT;
SELECT DB_NAME() AS db, 'before' AS moment, @maint AS maintenance_rows, @data + @reg AS rows_with_new_data;
IF (@maint > 0 OR @data > 0 OR @reg > 0) AND ISNULL(CAST(SESSION_CONTEXT(N'biomed_life_record_rollback_accepts_loss') AS INT), 0) <> 1
  THROW 51595, N'There is maintenance or life-record data: set biomed_life_record_rollback_accepts_loss to confirm.', 1;

BEGIN TRY
  BEGIN TRANSACTION;
  IF OBJECT_ID(N'dbo.biomed_maintenance_guard', N'TR') IS NOT NULL DROP TRIGGER [dbo].[biomed_maintenance_guard];
  IF OBJECT_ID(N'dbo.biomed_maintenance', N'U') IS NOT NULL DROP TABLE [dbo].[biomed_maintenance];
  IF EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'biomed_form_record_equipment_idx' AND object_id = OBJECT_ID(N'dbo.biomed_registro')) DROP INDEX [biomed_form_record_equipment_idx] ON [dbo].[biomed_registro]; -- english-check-ignore: legacy table
  IF COL_LENGTH(N'dbo.biomed_registro', N'equipment_json') IS NOT NULL ALTER TABLE [dbo].[biomed_registro] DROP COLUMN [equipment_json]; -- english-check-ignore: legacy table
  IF COL_LENGTH(N'dbo.biomed_registro', N'equipment_id') IS NOT NULL ALTER TABLE [dbo].[biomed_registro] DROP COLUMN [equipment_id]; -- english-check-ignore: legacy table
  IF OBJECT_ID(N'dbo.biomed_equipment_maintenance_interval_ck', N'C') IS NOT NULL ALTER TABLE [dbo].[biomed_equipo] DROP CONSTRAINT [biomed_equipment_maintenance_interval_ck]; -- english-check-ignore: legacy table
  IF OBJECT_ID(N'dbo.biomed_equipment_useful_life_ck', N'C') IS NOT NULL ALTER TABLE [dbo].[biomed_equipo] DROP CONSTRAINT [biomed_equipment_useful_life_ck]; -- english-check-ignore: legacy table
  IF COL_LENGTH(N'dbo.biomed_equipo', N'maintenance_interval_months') IS NOT NULL ALTER TABLE [dbo].[biomed_equipo] DROP COLUMN [maintenance_interval_months]; -- english-check-ignore: legacy table
  IF COL_LENGTH(N'dbo.biomed_equipo', N'useful_life_years') IS NOT NULL ALTER TABLE [dbo].[biomed_equipo] DROP COLUMN [useful_life_years]; -- english-check-ignore: legacy table
  IF COL_LENGTH(N'dbo.biomed_equipo', N'intake_date') IS NOT NULL ALTER TABLE [dbo].[biomed_equipo] DROP COLUMN [intake_date]; -- english-check-ignore: legacy table
  COMMIT TRANSACTION;
END TRY
BEGIN CATCH
  IF @@TRANCOUNT > 0 ROLLBACK TRANSACTION;
  THROW;
END CATCH;
SELECT DB_NAME() AS db, 'after' AS moment, OBJECT_ID(N'dbo.biomed_maintenance', N'U') AS biomed_maintenance;
