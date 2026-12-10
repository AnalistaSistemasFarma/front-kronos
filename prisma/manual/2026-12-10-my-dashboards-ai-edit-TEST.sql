/*
  "Mis tableros" > "Editar con IA" (2026-12-10, Nicolás Rivera, SynerLink conv 6 msgs 1751-1755). KRONOSDB_PRUEBAS only.
    1. api_permission dashboard_get (consulta): the kronos MCP returns the current definition of a page of the
       owner so an agent can edit it and save a NEW version with dashboard_save.
  Not granted to any API client here (grants are per key, see the pilot acta).
  No table changes: undo moves generated_page.current_version_id; audit uses the existing 'save' event.
  SQL RULE 2026-11-25: one batch, XACT_ABORT, LOCK_TIMEOUT 5000, validation, COMMIT or ROLLBACK + THROW.
  Rollback: DELETE dbo.api_client_permission WHERE permission_code = N'dashboard_get'; DELETE dbo.api_permission WHERE code = N'dashboard_get';
*/
SET NOCOUNT ON;
SET XACT_ABORT ON;
SET LOCK_TIMEOUT 5000;

IF DB_NAME() NOT IN (N'KRONOSDB_PRUEBAS', N'kronos_ci')
  THROW 53131, N'Unexpected database: this script is only for KRONOSDB_PRUEBAS.', 1;

BEGIN TRANSACTION;

IF NOT EXISTS (SELECT 1 FROM dbo.api_permission WHERE code = N'dashboard_get')
  INSERT INTO dbo.api_permission (code, [system], group_label, label, description, active, display_order, access_kind)
  VALUES (N'dashboard_get', N'synerlink', N'Tableros', N'Leer la definición de un tablero',
          N'Devuelve la definición actual y las versiones de un tablero del dueño para editarlo con dashboard_save. No devuelve datos.', 1, 1305, N'consulta');

DECLARE @perms INT = (SELECT COUNT(*) FROM dbo.api_permission WHERE code IN (N'dashboard_sources_list', N'dashboard_get', N'dashboard_save'));
IF @perms <> 3
BEGIN
  ROLLBACK TRANSACTION;
  THROW 53132, N'Validation failed: the dashboard_* permissions are incomplete.', 1;
END

COMMIT TRANSACTION;

SELECT @perms AS dashboard_permissions, @@TRANCOUNT AS open_transactions;
