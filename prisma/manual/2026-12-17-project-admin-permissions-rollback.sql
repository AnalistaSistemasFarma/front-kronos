/*
  Rollback of 2026-12-17-project-admin-permissions-{TEST,PROD}.sql (both databases).
  Removes the grants of the three project administration codes from every API client and the catalog rows.
  It does NOT turn the MCP default grant off: set MCP_PROJECT_ADMIN_TOOLS_DEFAULT=off for that.
  SQL RULE 2026-11-25: one batch, XACT_ABORT, LOCK_TIMEOUT 5000, validation, COMMIT or ROLLBACK + THROW.
*/
SET NOCOUNT ON;
SET XACT_ABORT ON;
SET LOCK_TIMEOUT 5000;

IF DB_NAME() NOT IN (N'KRONOSDB', N'KRONOSDB_PRUEBAS', N'kronos_ci')
  THROW 53174, N'Unexpected database.', 1;

BEGIN TRANSACTION;

DELETE FROM dbo.api_client_permission_company WHERE permission_code IN (N'proyecto_actualizar', N'proyecto_miembros', N'proyecto_aplicar_cambios');
DELETE FROM dbo.api_client_permission WHERE permission_code IN (N'proyecto_actualizar', N'proyecto_miembros', N'proyecto_aplicar_cambios');
DELETE FROM dbo.api_permission WHERE code IN (N'proyecto_actualizar', N'proyecto_miembros', N'proyecto_aplicar_cambios');

DECLARE @left INT = (SELECT COUNT(*) FROM dbo.api_permission WHERE code IN (N'proyecto_actualizar', N'proyecto_miembros', N'proyecto_aplicar_cambios'))
                  + (SELECT COUNT(*) FROM dbo.api_client_permission WHERE permission_code IN (N'proyecto_actualizar', N'proyecto_miembros', N'proyecto_aplicar_cambios'));
IF @left <> 0
BEGIN
  ROLLBACK TRANSACTION;
  THROW 53175, N'Validation failed: project administration permission rows remain.', 1;
END

COMMIT TRANSACTION;

SELECT @left AS remaining_rows, @@TRANCOUNT AS open_transactions;
