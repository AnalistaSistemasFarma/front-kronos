/*
  ROLLBACK OF THE SEED (TEST ONLY) — "Mis tableros" pilot (2026-12-10). DATABASE: KRONOSDB_PRUEBAS.
  Removes the menu subprocess and its grants, the api_permission codes, and deactivates the share workflow
  (it is not deleted when requests already use it). The catalog and pages go with the table rollback.
  SQL RULE 2026-11-25: one batch, XACT_ABORT, LOCK_TIMEOUT 5000, validation, COMMIT or ROLLBACK + THROW.
*/
SET NOCOUNT ON;
SET XACT_ABORT ON;
SET LOCK_TIMEOUT 5000;

IF DB_NAME() NOT IN (N'KRONOSDB_PRUEBAS', N'kronos_ci')
  THROW 53131, N'Unexpected database: this script is only for KRONOSDB_PRUEBAS.', 1;

DECLARE @sub INT = (SELECT TOP 1 id_subprocess FROM dbo.subprocess WHERE subprocess_url = N'/process/my-dashboards' ORDER BY id_subprocess);

BEGIN TRANSACTION;
IF @sub IS NOT NULL
BEGIN
  DELETE FROM dbo.subprocess_user_company WHERE id_subprocess = @sub;
  DELETE FROM dbo.subprocess WHERE id_subprocess = @sub;
END
DELETE FROM dbo.api_client_permission WHERE permission_code IN (N'dashboard_sources_list', N'dashboard_save');
DELETE FROM dbo.api_permission WHERE code IN (N'dashboard_sources_list', N'dashboard_save');
UPDATE dbo.process_category SET active = 0 WHERE process = 'Solicitud para compartir tablero';

IF EXISTS (SELECT 1 FROM dbo.subprocess WHERE subprocess_url = N'/process/my-dashboards')
   OR EXISTS (SELECT 1 FROM dbo.api_permission WHERE code IN (N'dashboard_sources_list', N'dashboard_save'))
BEGIN
  ROLLBACK TRANSACTION;
  THROW 53132, N'Validation failed: the "Mis tableros" seed is still there.', 1;
END
COMMIT TRANSACTION;
SELECT @@TRANCOUNT AS open_transactions;
