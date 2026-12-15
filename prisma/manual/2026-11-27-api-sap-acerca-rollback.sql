/*
  ROLLBACK — API SAP: «Qué es y estado» sub-page. 2026-11-27.
  For KRONOSDB_PRUEBAS or KRONOSDB. Removes the assignments of the subprocess
  /process/api-sap/acerca and the subprocess. It does NOT touch «Gestión de la API SAP» or the «API SAP» process.
  BEFORE: COPY_ONLY backup.
*/

SET XACT_ABORT ON;
SET NOCOUNT ON;

IF DB_NAME() NOT IN (N'KRONOSDB_PRUEBAS', N'kronos_ci', N'KRONOSDB')
  THROW 51497, N'Unexpected database.', 1;

DECLARE @SubUrl NVARCHAR(255) = N'/process/api-sap/acerca';

BEGIN TRY
  BEGIN TRANSACTION;
  DELETE suc FROM [dbo].[subprocess_user_company] suc
    JOIN [dbo].[subprocess] s ON s.id_subprocess = suc.id_subprocess
   WHERE LOWER(LTRIM(RTRIM(s.subprocess_url))) = @SubUrl;
  DELETE FROM [dbo].[subprocess] WHERE LOWER(LTRIM(RTRIM(subprocess_url))) = @SubUrl;
  COMMIT TRANSACTION;
END TRY
BEGIN CATCH
  IF @@TRANCOUNT > 0 ROLLBACK TRANSACTION;
  THROW;
END CATCH;

SELECT DB_NAME() AS database_name, (SELECT COUNT(*) FROM [dbo].[subprocess] WHERE subprocess_url = @SubUrl) AS subprocess_exists;
