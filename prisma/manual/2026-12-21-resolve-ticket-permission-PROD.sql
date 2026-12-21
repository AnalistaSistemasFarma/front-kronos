/*
  kronos_resolve_ticket (2026-12-21): API permission catalog row. KRONOSDB (production) only.
  The kronos MCP tool resolves a help-desk case on behalf of the person who writes to the assistant
  (mcp/src/tools/ticketResolve.ts). access_kind = 'escritura': only clients in write mode load it.
  Separate from kronos_create_ticket and from the read permissions. Not granted to any API client here.
  SQL RULE 2026-11-25: one batch, XACT_ABORT, LOCK_TIMEOUT 5000, validation, COMMIT or ROLLBACK + THROW.
  Rollback: 2026-12-21-resolve-ticket-permission-rollback.sql
*/
SET NOCOUNT ON;
SET XACT_ABORT ON;
SET LOCK_TIMEOUT 5000;

IF DB_NAME() <> N'KRONOSDB'
  THROW 53184, N'Unexpected database: this script is only for KRONOSDB.', 1;

BEGIN TRANSACTION;

IF NOT EXISTS (SELECT 1 FROM dbo.api_permission WHERE code = N'kronos_resolve_ticket')
  INSERT INTO dbo.api_permission (code, [system], group_label, label, description, active, display_order, access_kind)
  VALUES (N'kronos_resolve_ticket', N'synerlink', N'Help desk / tickets y actividades', N'Resolver tickets',
          N'Resuelve un caso de mesa de ayuda a nombre del técnico que le escribe al asistente, con la descripción de la resolución (requiere código de agente).', 1, 536, N'escritura');

DECLARE @ok INT = (SELECT COUNT(*) FROM dbo.api_permission
                   WHERE code = N'kronos_resolve_ticket' AND [system] = N'synerlink' AND active = 1 AND access_kind = N'escritura');
IF @ok <> 1
BEGIN
  ROLLBACK TRANSACTION;
  THROW 53185, N'Validation failed: kronos_resolve_ticket is not in the catalog as an active write permission.', 1;
END

COMMIT TRANSACTION;

SELECT @ok AS resolve_ticket_permission, @@TRANCOUNT AS open_transactions;
