/*
  kronos_create_ticket (2026-12-16): API permission catalog row. KRONOSDB_PRUEBAS only.
  The kronos MCP tool creates a help-desk case on behalf of the person who writes to the assistant
  (mcp/src/tools/ticketCreate.ts). access_kind = 'escritura': only clients in write mode load it.
  Not granted to any API client here.
  SQL RULE 2026-11-25: one batch, XACT_ABORT, LOCK_TIMEOUT 5000, validation, COMMIT or ROLLBACK + THROW.
  Run it with a personal account, never with an application login.
  Rollback: 2026-12-16-create-ticket-permission-rollback.sql
*/
SET NOCOUNT ON;
SET XACT_ABORT ON;
SET LOCK_TIMEOUT 5000;

IF DB_NAME() NOT IN (N'KRONOSDB_PRUEBAS', N'kronos_ci')
  THROW 53161, N'Unexpected database: this script is only for KRONOSDB_PRUEBAS.', 1;

BEGIN TRANSACTION;

IF NOT EXISTS (SELECT 1 FROM dbo.api_permission WHERE code = N'kronos_create_ticket')
  INSERT INTO dbo.api_permission (code, [system], group_label, label, description, active, display_order, access_kind)
  VALUES (N'kronos_create_ticket', N'synerlink', N'Help desk / tickets y actividades', N'Crear tickets',
          N'Crea un caso de mesa de ayuda a nombre de la persona que le escribe al asistente (requiere código de agente).', 1, 535, N'escritura');

DECLARE @ok INT = (SELECT COUNT(*) FROM dbo.api_permission
                   WHERE code = N'kronos_create_ticket' AND [system] = N'synerlink' AND active = 1 AND access_kind = N'escritura');
IF @ok <> 1
BEGIN
  ROLLBACK TRANSACTION;
  THROW 53162, N'Validation failed: kronos_create_ticket is not in the catalog as an active write permission.', 1;
END

COMMIT TRANSACTION;

SELECT @ok AS create_ticket_permission, @@TRANCOUNT AS open_transactions;
