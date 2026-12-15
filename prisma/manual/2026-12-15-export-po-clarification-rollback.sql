/*
  ROLLBACK — "Export PO clarification" module. Undoes 2026-12-15-export-po-clarification-permission.sql:
    - removes the granted permissions (subprocess_user_company) of the subprocess,
    - deletes the subprocess (the shared «Solicitudes» process is NOT touched).
  Does not touch the clarification workflow or its requests. Idempotent.

  GUARD: only KRONOSDB, KRONOSDB_PRUEBAS or the ephemeral CI database.
*/

SET XACT_ABORT ON;
SET NOCOUNT ON;
SET LOCK_TIMEOUT 5000;

IF DB_NAME() NOT IN (N'KRONOSDB', N'KRONOSDB_PRUEBAS', N'kronos_ci')
  THROW 51442, N'Unexpected database: this rollback only runs on KRONOSDB, KRONOSDB_PRUEBAS or kronos_ci.', 1;

DECLARE @Url NVARCHAR(255) = N'/process/export-po-clarification';

SELECT DB_NAME() AS db, 'before' AS stage, s.id_subprocess, s.subprocess,
       (SELECT COUNT(*) FROM [dbo].[subprocess_user_company] suc WHERE suc.id_subprocess = s.id_subprocess) AS granted
FROM [dbo].[subprocess] s WHERE s.subprocess_url = @Url;

BEGIN TRY
  BEGIN TRANSACTION;

  DELETE suc FROM [dbo].[subprocess_user_company] suc
  JOIN [dbo].[subprocess] s ON s.id_subprocess = suc.id_subprocess
  WHERE s.subprocess_url = @Url;

  DELETE FROM [dbo].[subprocess] WHERE subprocess_url = @Url;

  COMMIT TRANSACTION;
END TRY
BEGIN CATCH
  IF @@TRANCOUNT > 0 ROLLBACK TRANSACTION;
  THROW;
END CATCH;

SELECT DB_NAME() AS db, 'after' AS stage, COUNT(*) AS remaining
FROM [dbo].[subprocess] WHERE subprocess_url = @Url;
