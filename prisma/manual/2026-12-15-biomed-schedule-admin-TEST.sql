/*
  MANUAL PASS (TEST) — Biomedical engineering · schedule administrators and responsible engineer (2026-12-15).
  WHAT IT DOES (idempotent; existing data untouched): the SAME DDL block as
  prisma/migrations/20261215150000_biomed_schedule_admin/migration.sql (1 NULL column on dbo.biomed_equipo),
  then the permission marker subprocess «SGC · Ingeniería biomédica · administrador».
  ORDER: BEFORE the code. ROLLBACK: prisma/manual/2026-12-15-biomed-schedule-admin-rollback.sql
  AFTER: give the marker to Andrea Barragán, Byron Guerrero and María Camila (OLP) in Administración de usuarios.
*/

SET NOCOUNT ON;
SET LOCK_TIMEOUT 5000;

IF DB_NAME() NOT IN (N'KRONOSDB_PRUEBAS', N'kronos_ci')
  THROW 51980, N'Unexpected database: this script is only for KRONOSDB_PRUEBAS.', 1;

SET XACT_ABORT ON;

-- Responsible engineer (email) of the scheduled maintenance; cleared when the next preventive is recorded.
IF COL_LENGTH(N'dbo.biomed_equipo', N'scheduled_engineer_email') IS NULL
  ALTER TABLE [dbo].[biomed_equipo] ADD [scheduled_engineer_email] NVARCHAR(255) NULL; -- english-check-ignore: legacy table

/* DDL-BLOCK-END */

-- Permission marker of the module administrators (no menu card). They get it in Administración de usuarios.
DECLARE @ProcessId INT = (SELECT TOP 1 id_process FROM [dbo].[subprocess] WHERE subprocess_url = N'/process/sgc-documental/biomedica' ORDER BY id_subprocess);
IF @ProcessId IS NULL
  THROW 51982, N'The biomedical engineering subprocess does not exist: run the 2026-11-06 biomedical script first.', 1;
IF NOT EXISTS (SELECT 1 FROM [dbo].[subprocess] WHERE subprocess_url = N'/process/sgc-documental/biomedica/admin')
  INSERT INTO [dbo].[subprocess] (subprocess, id_process, subprocess_url) VALUES (N'SGC · Ingeniería biomédica · administrador', @ProcessId, N'/process/sgc-documental/biomedica/admin');

SELECT DB_NAME() AS db, COL_LENGTH(N'dbo.biomed_equipo', N'scheduled_engineer_email') AS engineer_col,
       (SELECT COUNT(*) FROM [dbo].[subprocess] WHERE subprocess_url = N'/process/sgc-documental/biomedica/admin') AS admin_marker;
