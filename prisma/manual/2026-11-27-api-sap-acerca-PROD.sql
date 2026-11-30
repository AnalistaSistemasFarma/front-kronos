/*
  MANUAL STEP (PROD) — API SAP: «Qué es y estado» sub-page. 2026-11-27.
  DATABASE: KRONOSDB (the script stops on any other database).

  WHAT IT DOES (idempotent; it only inserts, it does not delete or change existing rows):
    1. Process «API SAP» (if it does not exist).
    2. Subprocess «Qué es y estado» with URL /process/api-sap/acerca (shown in the menu).
       Same value as API_SAP_INFO_URL in lib/api-sap-status/servers.ts.
    It is NOT assigned to anyone. Assign it in Administración → Usuarios → Asignar subprocesos.
    Users who already have «Gestión de la API SAP» also get in, with nothing more to assign.
    The page only shows information and status: it does not change anything in the API.

  BEFORE: COPY_ONLY backup of the database. HOW TO RUN: SSMS (F5). ONLY in the authorized release window, after it is validated in TEST.
  ROLLBACK: prisma/manual/2026-11-27-api-sap-acerca-rollback.sql
*/

SET XACT_ABORT ON;
SET NOCOUNT ON;

IF DB_NAME() NOT IN (N'KRONOSDB')
  THROW 51496, N'Unexpected database: this script is only for KRONOSDB.', 1;

DECLARE @ProcessName NVARCHAR(255) = N'API SAP';
DECLARE @SubName     NVARCHAR(255) = N'Qué es y estado';
DECLARE @SubUrl      NVARCHAR(255) = N'/process/api-sap/acerca';

BEGIN TRY
  BEGIN TRANSACTION;

  DECLARE @ProcessId INT = (SELECT TOP 1 id_process FROM [dbo].[process] WHERE process = @ProcessName ORDER BY id_process);
  IF @ProcessId IS NULL
  BEGIN
    INSERT INTO [dbo].[process] (process) VALUES (@ProcessName);
    SET @ProcessId = SCOPE_IDENTITY();
  END

  IF NOT EXISTS (SELECT 1 FROM [dbo].[subprocess] WHERE LOWER(LTRIM(RTRIM(subprocess_url))) = @SubUrl)
    INSERT INTO [dbo].[subprocess] (subprocess, id_process, subprocess_url) VALUES (@SubName, @ProcessId, @SubUrl);

  COMMIT TRANSACTION;
END TRY
BEGIN CATCH
  IF @@TRANCOUNT > 0 ROLLBACK TRANSACTION;
  THROW;
END CATCH;

/* Check */
SELECT s.id_subprocess, s.subprocess, p.process, s.subprocess_url,
       (SELECT COUNT(*) FROM [dbo].[subprocess_user_company] suc WHERE suc.id_subprocess = s.id_subprocess) AS users_with_access
  FROM [dbo].[subprocess] s
  JOIN [dbo].[process] p ON p.id_process = s.id_process
 WHERE s.subprocess_url = @SubUrl;
