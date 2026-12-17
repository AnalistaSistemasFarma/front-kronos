/*
  Project administration by agents (2026-12-17, Nicolás Rivera, SynerLink conv 1 msgs 56670-56711):
  API permission catalog rows. KRONOSDB_PRUEBAS only.
  mcp/src/tools/projectAdmin.ts. Agent keys already get these codes by default in the MCP
  (MCP_PROJECT_ADMIN_TOOLS_DEFAULT=off turns that off); these rows make them visible and grantable in
  the "Permisos API" screen.
    - proyecto_actualizar, proyecto_miembros: access_kind 'consulta' (alone they only preview a change);
    - proyecto_aplicar_cambios: access_kind 'escritura' (only clients in write mode load it).
  Not granted to any API client here.
  SQL RULE 2026-11-25: one batch, XACT_ABORT, LOCK_TIMEOUT 5000, validation, COMMIT or ROLLBACK + THROW.
  Run it with a personal account, never with an application login.
  Rollback: 2026-12-17-project-admin-permissions-rollback.sql
*/
SET NOCOUNT ON;
SET XACT_ABORT ON;
SET LOCK_TIMEOUT 5000;

IF DB_NAME() NOT IN (N'KRONOSDB_PRUEBAS', N'kronos_ci')
  THROW 53171, N'Unexpected database: this script is only for KRONOSDB_PRUEBAS.', 1;

BEGIN TRANSACTION;

INSERT INTO dbo.api_permission (code, [system], group_label, label, description, active, display_order, access_kind)
SELECT v.code, v.[system], v.group_label, v.label, v.description, v.active, v.display_order, v.access_kind
FROM (VALUES
  (N'proyecto_actualizar',      N'synerlink', N'Proyectos', N'Administrar un proyecto',          N'Fechas, estado, avance, prioridad y descripción de un proyecto, a nombre de la persona que escribe y con lo que ella puede en la pantalla. Sin «Aplicar cambios en proyectos» solo muestra la vista previa. Exige código de agente.', 1, 930, N'consulta'),
  (N'proyecto_miembros',        N'synerlink', N'Proyectos', N'Administrar miembros',             N'Agregar, retirar o cambiar el rol de miembros de un proyecto, a nombre de la persona que escribe. Sin «Aplicar cambios en proyectos» solo muestra la vista previa. Exige código de agente.', 1, 940, N'consulta'),
  (N'proyecto_aplicar_cambios', N'synerlink', N'Proyectos', N'Aplicar cambios en proyectos',     N'Aplica los cambios de Administrar un proyecto y Administrar miembros que la persona confirmó en el chat (botón de aprobación). Exige código de agente.', 1, 950, N'escritura')
) AS v (code, [system], group_label, label, description, active, display_order, access_kind)
WHERE NOT EXISTS (SELECT 1 FROM dbo.api_permission p WHERE p.code = v.code);

DECLARE @ok INT = (SELECT COUNT(*) FROM dbo.api_permission
                   WHERE [system] = N'synerlink' AND active = 1
                     AND ((code IN (N'proyecto_actualizar', N'proyecto_miembros') AND access_kind = N'consulta')
                       OR (code = N'proyecto_aplicar_cambios' AND access_kind = N'escritura')));
IF @ok <> 3
BEGIN
  ROLLBACK TRANSACTION;
  THROW 53173, N'Validation failed: the three project administration permissions are not in the catalog as expected.', 1;
END

COMMIT TRANSACTION;

SELECT @ok AS project_admin_permissions, @@TRANCOUNT AS open_transactions;
