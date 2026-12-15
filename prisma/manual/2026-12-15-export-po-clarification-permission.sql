/*
  MANUAL STEP — "Export PO clarification" module: menu permission subprocess.

  PREREQUISITE: the workflow «Aclaración de la orden de compra - Exportaciones» (PR #1396).
  Without it the module opens empty; it is not required here so the menu can be enabled first.

  WHAT IT DOES (idempotent; inserts only):
    1. Menu container process «Solicitudes» (created if missing).
    2. Permission subprocess (same as lib/export-po-clarification/constants.ts):
         /process/export-po-clarification
         (read-only board: grid per purchase order, tasks per area and documents)
    3. Grants NOTHING: it stays OFF by default and is enabled per user and company in
       Administration → Users. SynerLink administrators always see it.

  GUARD: only KRONOSDB, KRONOSDB_PRUEBAS or the ephemeral CI database.
  Test database first; production only with the release approval.
  ROLLBACK: prisma/manual/2026-12-15-export-po-clarification-rollback.sql
*/

SET XACT_ABORT ON;
SET NOCOUNT ON;
SET LOCK_TIMEOUT 5000;

IF DB_NAME() NOT IN (N'KRONOSDB', N'KRONOSDB_PRUEBAS', N'kronos_ci')
  THROW 51440, N'Unexpected database: this script only runs on KRONOSDB, KRONOSDB_PRUEBAS or kronos_ci.', 1;

DECLARE @ProcessName NVARCHAR(255) = N'Solicitudes';
DECLARE @Url         NVARCHAR(255) = N'/process/export-po-clarification';
DECLARE @MenuLabel   NVARCHAR(255) = N'Aclaración exterior';

SELECT DB_NAME() AS db, 'before' AS stage, s.id_subprocess, s.subprocess, s.subprocess_url
FROM [dbo].[subprocess] s WHERE s.subprocess_url = @Url;

BEGIN TRY
  BEGIN TRANSACTION;

  DECLARE @ProcessId INT = (SELECT TOP 1 id_process FROM [dbo].[process] WHERE process = @ProcessName ORDER BY id_process);
  IF @ProcessId IS NULL
  BEGIN
    INSERT INTO [dbo].[process] (process) VALUES (@ProcessName);
    SET @ProcessId = SCOPE_IDENTITY();
  END

  IF NOT EXISTS (SELECT 1 FROM [dbo].[subprocess] WHERE subprocess_url = @Url)
    INSERT INTO [dbo].[subprocess] (subprocess, id_process, subprocess_url) VALUES (@MenuLabel, @ProcessId, @Url);

  IF (SELECT COUNT(*) FROM [dbo].[subprocess] WHERE subprocess_url = @Url) <> 1
    THROW 51441, N'Expected exactly one subprocess for the module URL.', 1;

  COMMIT TRANSACTION;
END TRY
BEGIN CATCH
  IF @@TRANCOUNT > 0 ROLLBACK TRANSACTION;
  THROW;
END CATCH;

SELECT DB_NAME() AS db, 'after' AS stage, p.process, s.id_subprocess, s.subprocess, s.subprocess_url,
       (SELECT COUNT(*) FROM [dbo].[subprocess_user_company] suc WHERE suc.id_subprocess = s.id_subprocess) AS granted
FROM [dbo].[subprocess] s JOIN [dbo].[process] p ON p.id_process = s.id_process
WHERE s.subprocess_url = @Url;
