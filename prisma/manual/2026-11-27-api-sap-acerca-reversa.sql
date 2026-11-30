/*
  REVERSA — API SAP: subpágina «Qué es y estado». 2026-11-27.
  Sirve para KRONOSDB_PRUEBAS o KRONOSDB. Quita las asignaciones del subproceso
  /process/api-sap/acerca y el subproceso. NO toca «Gestión de la API SAP» ni el proceso «API SAP».
  ANTES: respaldo COPY_ONLY.
*/

SET XACT_ABORT ON;
SET NOCOUNT ON;

IF DB_NAME() NOT IN (N'KRONOSDB_PRUEBAS', N'kronos_ci', N'KRONOSDB')
  THROW 51497, N'Base no esperada.', 1;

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

SELECT DB_NAME() AS base, (SELECT COUNT(*) FROM [dbo].[subprocess] WHERE subprocess_url = @SubUrl) AS subproceso_existe;
